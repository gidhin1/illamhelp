"""After a production web build, check two web processes with shared disposable Redis."""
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

from rehearse import REDIS, docker, free_port, stop, wait_until

WEB = Path(__file__).resolve().parents[2] / "web"


class MemberFixture(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        profiles = {"Bearer fixture-a": "First member", "Bearer fixture-b": "Second member"}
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

    def log_message(self, *args):
        pass


def get(port, path, cookie=None, marker=None):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
    try:
        headers = {} if cookie is None else {"Cookie": "illamhelp_member_session=" + cookie}
        if marker:
            headers["X-IllamHelp-Confirmed-Login"] = marker
        connection.request("GET", path, headers=headers)
        reply = connection.getresponse()
        return reply.status, reply.getheader("Cache-Control", ""), reply.read()
    finally:
        connection.close()


def main():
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
                       WEB_AUTH_CLIENT_SECRET="fixture", WEB_AUTH_REDIS_URL=f"redis://127.0.0.1:{redis_port}",
                       WEB_AUTH_API_URL=f"http://127.0.0.1:{upstream.server_port}", NEXT_TELEMETRY_DISABLED="1")
            log = cleanup.enter_context(tempfile.TemporaryFile())
            proc = subprocess.Popen(["node", "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", str(port)],
                                    env=env, cwd=WEB, stdout=log, stderr=subprocess.STDOUT)
            cleanup.callback(stop, proc)
            wait_until(lambda: get(port, "/_next/static/" + asset)[0] == 200, 30)
            ports.append(port)
        for port in ports:
            for path in ("/api/member/people/workers", "/api/member/jobs/discover"):
                for index in (1, 0, 1):
                    status, cache, data = get(port, path, cookies[index], markers[index])
                    assert status == 200 and "no-store" in cache, (status, cache)
                    assert json.loads(data)["member"] == ("First member", "Second member")[index]
                for cookie, marker in ((None, None), (None, markers[0]), (cookies[1], None), (cookies[1], markers[0])):
                    status, cache, data = get(port, path, cookie, marker)
                    assert status == 401 and "no-store" in cache and not data
            status, cache, data = get(port, "/_next/static/" + asset, cookies[0])
            assert status == 200 and data and "immutable" in cache and "public" in cache, cache
        docker("exec", redis, "redis-cli", "DEL", "illamhelp:web:session:" + cookies[0])
        for port in ports:
            assert get(port, "/api/member/jobs/discover", cookies[0], markers[0])[0] == 401
            assert get(port, "/api/member/jobs/discover", cookies[1], markers[1])[0] == 200
        print("Two production web processes passed Discover and People account isolation, shared revocation, "
              "private no-store and immutable static asset checks.")


if __name__ == "__main__":
    main()
