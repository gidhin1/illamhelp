"""Exercise two packaged APIs on loopback against a disposable PostgreSQL database.
Usage: python3 tests/overload/rehearse.py api-java/target/api-0.1.0.jar
"""
import concurrent.futures
import contextlib
import http.client
import http.server
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import threading
import time
import zipfile
from pathlib import Path

from alerts import PRIMARY, Receiver

POSTGRES = "postgres:18-alpine@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71"


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True, timeout=60).strip()


REDIS = "redis@sha256:5624857f9a20b7d187dcf8d14b2aa7a5e4bf853ffb8658ceb83b6dfa74d6ab22"


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def probe(port, path=""):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=1)
    try:
        connection.request("GET", "/api/health" + path)
        response = connection.getresponse()
        response.read()
        return response.status
    finally:
        connection.close()


def wait_until(predicate, seconds):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            if predicate():
                return
        except (ConnectionError, TimeoutError):
            pass
        time.sleep(0.2)
    raise RuntimeError("Timed out waiting for " + predicate.__name__)


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=45)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
            raise


def session_request(port, action, body):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=6)
    try:
        connection.request("POST", "/api/auth/" + action, body,
                           {"Content-Type": "application/json"})
        response = connection.getresponse()
        response.read()
        return response.status
    finally:
        connection.close()


class LogoutFixture(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/realms/illamhelp/protocol/openid-connect/logout":
            self.send_error(404)
            return
        self.server.entered.set()
        if not self.server.allow_reply.wait(5):
            self.send_error(504)
            return
        self.send_response(204)
        self.end_headers()

    def log_message(self, *args):
        pass


def check_documentation(port):
    paths = Path(__file__).resolve().parents[2] / "api-java/src/test/resources/api-documentation-paths.txt"
    for path in paths.read_text(encoding="utf-8").splitlines():
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
        try:
            conn.request("GET", path)
            reply = conn.getresponse()
            body = reply.read().lower()
            if reply.status != 401 or reply.getheader("Location") or any(
                marker in body for marker in (b"swagger", b"openapi", b"<html")
            ):
                raise AssertionError(f"Unexpected documentation response at {path} ({reply.status})")
        finally:
            conn.close()


def run(jar):
    # TC-QAQ-003-B. Inspect the actual release artifact before exercising both replicas.
    with zipfile.ZipFile(jar) as package:
        if any(Path(entry).name.lower().startswith(("springdoc-", "swagger-")) for entry in package.namelist()):
            raise AssertionError("API package contains runtime documentation libraries")
    password = secrets.token_hex(24)
    with contextlib.ExitStack() as cleanup:
        database = docker("run", "--rm", "-d", "-p", "127.0.0.1::5432",
                          "-e", "POSTGRES_PASSWORD=" + password, POSTGRES)
        cleanup.callback(docker, "stop", database)
        db_port = docker("port", database, "5432/tcp").split(":")[-1]
        wait_until(lambda: subprocess.run(["docker", "exec", database, "pg_isready", "-h",
                   "127.0.0.1", "-U", "postgres"], stdout=subprocess.DEVNULL).returncode == 0, 35)
        redis = docker("run", "--rm", "-d", "-p", "127.0.0.1::6379", REDIS)
        cleanup.callback(docker, "stop", redis)
        redis_port = docker("port", redis, "6379/tcp").split(":")[-1]
        identity = http.server.ThreadingHTTPServer(("127.0.0.1", 0), LogoutFixture)
        identity.entered = threading.Event()
        identity.allow_reply = threading.Event()
        cleanup.callback(identity.server_close)
        threading.Thread(target=identity.serve_forever, daemon=True).start()
        cleanup.callback(identity.shutdown)
        ports, processes = [], []
        for replica in ("a", "b"):
            port = free_port()
            env = {key: os.environ[key] for key in ("JAVA_HOME", "HOME", "PATH") if key in os.environ}
            env.update(KEYCLOAK_URL=f"http://127.0.0.1:{identity.server_port}", PORT=str(port), GRPC_PORT="0", SERVER_ADDRESS="127.0.0.1",
                       SPRING_GRPC_SERVER_ADDRESS="127.0.0.1:0",
                       DATABASE_URL=f"jdbc:postgresql://127.0.0.1:{db_port}/postgres?ApplicationName=p14-{replica}",
                       POSTGRES_PASSWORD=password, DB_POOL_MAX="6", PROFILE_PII_ENCRYPTION_KEY=secrets.token_hex(24),
                       REDIS_URL=f"redis://127.0.0.1:{redis_port}", AUTH_RATE_LIMIT_MAX="2", OPENSEARCH_ENABLED="false",
                       OUTBOX_ENABLED="false", MEDIA_MODERATION_WORKER_ENABLED="false")
            log = cleanup.enter_context(tempfile.TemporaryFile(mode="w+"))
            process = subprocess.Popen(["java", "-Xmx384m", "-jar", str(jar)], env=env,
                                       stdout=log, stderr=subprocess.STDOUT)
            cleanup.callback(stop, process)

            def ready():
                if process.poll() is not None:
                    log.seek(0)
                    raise RuntimeError("Fixture API exited: " + log.read()[-2500:].replace(password, "[redacted]"))
                return probe(port) == 200

            wait_until(ready, 75)
            check_documentation(port)
            ports.append(port)
            processes.append(process)

        # Invalid login forms exercise the anonymous limit without contacting an identity provider.
        for port, expected in zip([ports[0], ports[1], ports[0], ports[1]], [400, 400, 429, 429]):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
            try:
                conn.request("POST", "/api/auth/login", "{}", {"Content-Type": "application/json"})
                reply = conn.getresponse()
                assert reply.status == expected, (expected, reply.status)
                if expected == 429:
                    assert reply.getheader("Retry-After") == "60"
                reply.read()
            finally:
                conn.close()

        def sessions(replica):
            sql = f"SELECT count(*) FROM pg_stat_activity WHERE application_name='p14-{replica}'"
            return int(docker("exec", database, "psql", "-U", "postgres", "-Atc", sql))

        overlap = [sessions(name) for name in ("a", "b")]
        assert all(1 <= count <= 6 for count in overlap), overlap
        work = [(port, path) for port in ports for path in ("", "/live", "/startup")]
        unavailable = {}
        maximum = 0
        samples = 0

        def measure(item):
            start = time.monotonic()
            return probe(*item), time.monotonic() - start

        receiver = Receiver()
        receiver.readiness(0, [probe(port) for port in ports])
        assert not receiver.active
        docker("pause", database)
        start = time.monotonic()
        try:
            with concurrent.futures.ThreadPoolExecutor(max_workers=len(work)) as clients:
                while time.monotonic() - start < 60:
                    readiness = []
                    for (port, path), (status, duration) in zip(work, clients.map(measure, work)):
                        elapsed = time.monotonic() - start
                        if path:
                            assert status == 200, (path, status)
                        elif status == 503:
                            unavailable.setdefault(port, elapsed)
                        else:
                            assert status == 200 and elapsed < 5 and port not in unavailable, (port, status, elapsed)
                        if not path:
                            readiness.append(status)
                        maximum = max(maximum, duration)
                        samples += 1
                    receiver.readiness(elapsed, readiness)
                    if receiver.active and len(receiver.receipts) == 1:
                        receiver.acknowledge(elapsed, receiver.receipts[0].incident, PRIMARY)
                    time.sleep(0.4)
        finally:
            docker("unpause", database)
        assert len(unavailable) == 2
        recovery = time.monotonic()
        wait_until(lambda: all(probe(port) == 200 for port in ports), 20)
        recovered = time.monotonic() - recovery
        receiver.readiness(time.monotonic() - start, [probe(port) for port in ports])
        assert [(r.signal, r.action) for r in receiver.receipts] == [
            ("zero-ready", "opened"), ("zero-ready", "acknowledged"), ("zero-ready", "recovered")
        ]
        print(f"Zero-ready alert at {receiver.receipts[0].at:.3f}s, local acknowledgement, "
              f"recovery at {receiver.receipts[-1].at:.3f}s.")
        drain = time.monotonic()
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as client:
            grant = '{"refreshToken":"fixture"}'
            pending = client.submit(session_request, ports[0], "logout", grant)
            try:
                assert identity.entered.wait(3), "API did not reach the fixture identity provider"
                assert session_request(ports[0], "logout", grant) == 503, "Logout capacity must remain bounded"
                # Invalid input must reach validation without exchanging another grant.
                assert session_request(ports[0], "refresh", "{}") == 400, "Logout blocked independent renewal"
                processes[0].terminate()

                def draining():
                    try:
                        return probe(ports[0]) == 503
                    except ConnectionError:
                        return True

                wait_until(draining, 2)
                assert probe(ports[1]) == 200
            finally:
                identity.allow_reply.set()
            assert pending.result(timeout=5) == 201, "The admitted logout must finish during shutdown"
        processes[0].wait(timeout=45)
        wait_until(lambda: sessions("a") == 0 and probe(ports[1]) == 200, 5)
        print(f"Shared Redis retries 400/400/429/429. 60s PostgreSQL pause, {samples} requests, max probe {maximum:.3f}s, "
              f"both unready by {max(unavailable.values()):.3f}s, both recovered in {recovered:.3f}s. "
              f"Pre-fault connections {overlap}, in-flight logout completed and first replica drained in {time.monotonic()-drain:.3f}s.")


if __name__ == "__main__":
    run(Path(sys.argv[1]).resolve(strict=True))
