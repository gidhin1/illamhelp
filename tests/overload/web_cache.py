"""After a production web build, check two web processes with shared disposable Redis."""
from concurrent.futures import ThreadPoolExecutor
import base64
import contextlib
import http.client
import http.server
import json
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
import threading
import time
from urllib.parse import parse_qs

from rehearse import REDIS, docker, free_port, stop, wait_until

WEB = Path(__file__).resolve().parents[2] / "web"


def fixture_token(name):
    claims = json.dumps(dict(sub="member", jti=name)).encode()
    return "e30." + base64.urlsafe_b64encode(claims).decode().rstrip("=") + ".fixture"


class MemberFixture(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        profiles = {"Bearer fixture-a": "First member", "Bearer fixture-b": "Second member",
                    "Bearer " + fixture_token("renewed"): "First member"}
        if self.path == "/auth/me" and self.headers.get("Authorization") == "Bearer " + fixture_token("renewed"):
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(dict(userId="member", tokenSubject="member", publicUserId="worker")).encode())
            return
        name = profiles.get(self.headers.get("Authorization"))
        if not name or self.path not in ("/jobs/discover", "/people/workers"):
            self.send_error(403)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        # Even if a service allows caching, the web boundary owns the private response.
        self.send_header("Cache-Control", "public, max-age=3600")
        self.end_headers()
        self.wfile.write(json.dumps({"member": name}).encode())

    def do_POST(self):
        # Only the synthetic issuer receives these calls. Never echo request bodies.
        fields = parse_qs(self.rfile.read(int(self.headers["Content-Length"])).decode())
        grant = fields.get("refresh_token")
        if fields.get("client_id") != ["illamhelp-member-web"] or grant not in (["initial"], ["rotated"]):
            self.send_error(400)
            return
        if self.path == "/protocol/openid-connect/logout":
            self.server.calls.append("logout initial" if grant == ["initial"] else "logout rotated")
            self.send_response(204)
            self.end_headers()
            return
        if (self.path != "/protocol/openid-connect/token" or grant != ["initial"]
                or fields.get("grant_type") != ["refresh_token"]):
            self.send_error(400)
            return
        self.server.calls.append("rotate")
        self.server.entered.set()
        if not self.server.release.wait(4):
            self.send_error(504)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(dict(access_token=fixture_token("renewed"), refresh_token="rotated",
                                         expires_in=60, refresh_expires_in=120)).encode())

    def log_message(self, *args):
        pass


def request(port, path, cookie=None, marker=None, *, method="GET", sent=None):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=8)
    try:
        headers = {} if cookie is None else {"Cookie": "illamhelp_member_session=" + cookie}
        if marker:
            headers["X-IllamHelp-Confirmed-Login"] = marker
        if method == "POST":
            headers["Origin"] = f"http://127.0.0.1:{port}"
        connection.request(method, path, headers=headers)
        if sent:
            sent.wait()
        reply = connection.getresponse()
        assert not reply.getheader("Set-Cookie"), "A replica must not clear a newer login's cookie"
        return reply.status, reply.getheader("Cache-Control", ""), reply.read()
    finally:
        connection.close()


def check_renewal(redis, upstream, ports, independent, scenario):  # TC-SES-006-A TC-SES-007-A TC-REL-004-A
    # A second login for the same member must survive every interleaving.
    cookie, marker = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    key = "illamhelp:web:session:" + cookie
    lock = "{" + key + "}:refresh"
    session = json.dumps(dict(marker=marker, accessToken=fixture_token("expired"), refreshToken="initial",
                              accessExpires=0, expires=int(time.time() * 1000) + 120_000))
    docker("exec", redis, "redis-cli", "SET", key, session, "EX", "120")
    upstream.calls = []
    upstream.entered, upstream.release = threading.Event(), threading.Event()
    path = "/api/member/jobs/discover"

    def logout():
        status, cache, data = request(ports[1], "/api/member/logout", cookie, marker, method="POST")
        assert status == 200 and "no-store" in cache and json.loads(data) == {"success": True}

    with ThreadPoolExecutor(max_workers=6) as clients:
        reads = [clients.submit(request, ports[0], path, cookie, marker)]
        try:
            assert upstream.entered.wait(3), "First replica did not initiate renewal"
            if scenario == "renew first":
                # Dispatch three reads per process before allowing the issuer to respond.
                sent = threading.Barrier(6, timeout=3)
                reads.extend(clients.submit(request, ports[i % 2], path, cookie, marker, sent=sent)
                             for i in range(1, 6))
                sent.wait()
            else:
                if scenario == "logout first":
                    logout()
                else:
                    # Expire the lease without removing the in-flight reservation.
                    assert docker("exec", redis, "redis-cli", "DEL", lock) == "1"
                assert request(ports[1], path, cookie, marker)[0] == 401
        finally:
            upstream.release.set()
        for pending in reads:
            status, cache, data = pending.result()
            assert "no-store" in cache
            if scenario == "renew first":
                assert status == 200 and json.loads(data) == {"member": "First member"}
            else:
                assert status == 401 and not data
    if scenario == "renew first":
        logout()
    assert docker("exec", redis, "redis-cli", "EXISTS", key, lock) == "0"
    for port in ports:
        assert request(port, path, cookie, marker)[0] == 401
        status, cache, data = request(port, path, *independent)
        assert status == 200 and "no-store" in cache and json.loads(data) == {"member": "First member"}
    expected = ["rotate", "logout rotated"]
    if scenario == "logout first":
        expected.insert(1, "logout initial")
    assert upstream.calls == expected, f"Unexpected issuer activity during {scenario}"


def main():
    if not __debug__:
        raise SystemExit("Run without -O or PYTHONOPTIMIZE so all session checks execute.")
    build = WEB / ".next/static"
    asset = next(build.rglob("*.js")).relative_to(build).as_posix()
    with contextlib.ExitStack() as cleanup:
        redis = docker("run", "--rm", "-d", "-p", "127.0.0.1::6379", REDIS)
        cleanup.callback(docker, "stop", redis)
        redis_port = docker("port", redis, "6379/tcp").split(":")[-1]
        upstream = http.server.ThreadingHTTPServer(("127.0.0.1", 0), MemberFixture)
        cleanup.callback(upstream.server_close)
        threading.Thread(target=upstream.serve_forever, daemon=True).start()
        cleanup.callback(upstream.shutdown)
        cookies, markers = [], []
        for token in ("fixture-a", "fixture-b"):
            cookie = secrets.token_urlsafe(32)
            expiry = int(time.time() * 1000) + 600_000
            markers.append(secrets.token_urlsafe(32))
            session = json.dumps(dict(marker=markers[-1], accessToken=token, refreshToken="fixture",
                                      accessExpires=expiry, expires=expiry))
            docker("exec", redis, "redis-cli", "SET", "illamhelp:web:session:" + cookie, session, "EX", "600")
            cookies.append(cookie)
        ports = []
        for _ in range(2):
            port = free_port()
            origin = f"http://127.0.0.1:{port}"
            env = dict(PATH=os.environ["PATH"], HOME=os.environ["HOME"], WEB_AUTH_ORIGIN=origin, WEB_AUTH_ISSUER=origin,
                       WEB_AUTH_INTERNAL_ISSUER=f"http://127.0.0.1:{upstream.server_port}",
                       WEB_AUTH_CLIENT_SECRET="fixture", WEB_AUTH_REDIS_URL=f"redis://127.0.0.1:{redis_port}",
                       WEB_AUTH_API_URL=f"http://127.0.0.1:{upstream.server_port}", NEXT_TELEMETRY_DISABLED="1")
            log = cleanup.enter_context(tempfile.TemporaryFile())
            proc = subprocess.Popen(["node", "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", str(port)],
                                    env=env, cwd=WEB, stdout=log, stderr=subprocess.STDOUT)
            cleanup.callback(stop, proc)
            wait_until(lambda: request(port, "/_next/static/" + asset)[0] == 200, 30)
            ports.append(port)
        for port in ports:
            for path in ("/api/member/people/workers", "/api/member/jobs/discover"):
                for index in (1, 0, 1):
                    status, cache, data = request(port, path, cookies[index], markers[index])
                    assert status == 200 and "no-store" in cache, (status, cache)
                    assert json.loads(data)["member"] == ("First member", "Second member")[index]
                for cookie, marker in ((None, None), (None, markers[0]), (cookies[1], None), (cookies[1], markers[0])):
                    status, cache, data = request(port, path, cookie, marker)
                    assert status == 401 and "no-store" in cache and not data
            status, cache, data = request(port, "/_next/static/" + asset, cookies[0])
            assert status == 200 and data and "immutable" in cache and "public" in cache, cache
        for scenario in ("renew first", "logout first", "abandoned lease"):
            check_renewal(redis, upstream, ports, (cookies[0], markers[0]), scenario)
            print("Two-process hosted session check passed:", scenario)
        docker("exec", redis, "redis-cli", "DEL", "illamhelp:web:session:" + cookies[0])
        for port in ports:
            assert request(port, "/api/member/jobs/discover", cookies[0], markers[0])[0] == 401
            assert request(port, "/api/member/jobs/discover", cookies[1], markers[1])[0] == 200
        print("Two production web processes passed Discover and People account isolation, shared revocation, "
              "private no-store and immutable static asset checks.")


if __name__ == "__main__":
    main()
