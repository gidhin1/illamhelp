"""Optional member sign-in check. Only staff_renewal owns the disposable stack."""
from http.client import HTTPException
import json
import os
from pathlib import Path
import re
import secrets
import signal
import subprocess

from rehearse import docker, free_port, stop, wait_until
from web_cache import request

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
PROVISION = ROOT / "charts/illamhelp-local-infra/files/configure-member-clients.sh"
PASSED = b"Hosted member return passed."
STAGES = {
    "fixture validation", "launch chromium", "launch webkit", "member login", "interrupted login",
    "login theme", "decline analytics", "password link", "issuer redirect", "issuer form",
    "authorization callback", "return to setup", "return to jobs", "return to deletion", "profile setup",
    "profile confirmation", "sign out before setup", "authenticated Discover", "loopback isolation",
    "pending registration", "short verification link", "expired verification", "verification resend",
    "other signed-in member", "verification confirmation", "verification replay", "verified sign-in",
    "empty mailbox", "reset entry", "reset instructions", "reset feedback", "reset confirmation",
    "reset delivery", "password change", "password mismatch", "consumed link", "previous password",
}


def require_production_web():
    for name in (".env", ".env.local", ".env.production", ".env.production.local"):
        if os.path.lexists(WEB / name):
            raise RuntimeError("Use an isolated web checkout without production dotenv inputs")
    if not (WEB / ".next/BUILD_ID").is_file() or not (WEB / "node_modules/next/dist/bin/next").is_file():
        raise RuntimeError("Build the production web application before testing member return")


def check_container(cid, address, port):
    fields = '{{.Id}} {{.State.Running}} {{.HostConfig.AutoRemove}} {{index .Config.Labels "illamhelp.fixture"}}'
    if (not re.fullmatch("[a-f0-9]{64}", cid) or not re.fullmatch(r"127\.0\.0\.1:[1-9]\d{0,4}", address)
            or docker("inspect", "--type", "container", "--format", fields, cid) != cid + " true true staff-renewal"
            or docker("port", cid, f"{port}/tcp") != address):
        raise RuntimeError("Expected a disposable loopback container")


def provision(issuer, client, username, password, *, recovery=False):
    # Reuse the authenticated bootstrap context. Pass generated secrets only by environment or stdin.
    local = {k: os.environ[k] for k in ("PATH", "HOME", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG")
             if k in os.environ}
    settings = {key: client[key] for key in ("WEB_AUTH_ORIGIN", "WEB_AUTH_CLIENT_SECRET")}
    if recovery:
        settings["KEYCLOAK_SMTP_CONFIG"] = json.dumps({
            "from": "noreply@example.test", "host": "127.0.0.1", "port": "1025",
            "auth": "false", "ssl": "false", "starttls": "false"
        })
    flags = [part for key in settings for part in ("-e", key)]
    subprocess.run(["docker", "exec", "-i", *flags, issuer, "/bin/bash", "-s"],
                   env={**local, **settings}, input=PROVISION.read_bytes(),
                   stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT, timeout=90, check=True)
    account = dict(username=username, enabled=True, email=username + "@example.test", emailVerified=True,
                   firstName="Fixture", lastName="Member",
                   credentials=[dict(type="password", value=password, temporary=False)])
    subprocess.run(["docker", "exec", "-i", issuer, "/opt/keycloak/bin/kcadm.sh", "create", "users",
                    "-r", "illamhelp", "-f", "-"], env=local, input=json.dumps(account).encode(),
                   stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT, timeout=30, check=True)


def short_verification_window(issuer, address, mailbox):
    # The real application sends admin-generated actions. Never shorten a shared realm.
    check_container(issuer, address, 8080)
    check_container(issuer, mailbox, 8025)
    subprocess.run(["docker", "exec", issuer, "/opt/keycloak/bin/kcadm.sh", "update", "realms/illamhelp",
                    "-s", "actionTokenGeneratedByAdminLifespan=15", "--server", "http://localhost:8080"],
                   stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT, check=True, timeout=30)


def browser(env):
    expected = [PASSED]
    with subprocess.Popen(["node", "tests/overload/member_return.mjs"], env=env, cwd=ROOT,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True) as test:
        try:
            timeout = 180 if "ILLAMHELP_RETURN_MAILBOX" in env else 120
            if "ILLAMHELP_VERIFICATION_API" in env:
                timeout += 60
                expected = [b"Verification passed on chromium.", b"Verification passed on webkit.", PASSED]
            output, errors = test.communicate(timeout=timeout)
        finally:
            if test.poll() is None:
                os.killpg(test.pid, signal.SIGKILL)
    if test.returncode or output.splitlines() != expected:
        detail = re.search(rb"^Member return failed during ([a-zA-Z0-9 -]{1,80})\.$", errors, re.M)
        stage = detail.group(1).decode() if detail else None
        raise RuntimeError(f"Member return failed during {stage if stage in STAGES else 'browser check'}.")


def check_member_return(issuer, address, redis_id, redis, api_port, *, mailbox=None, verification=False):
    require_production_web()
    if (not os.environ.get("DOCKER_HOST", "unix://").startswith("unix://") or
            not docker("context", "inspect", "--format", '{{(index .Endpoints "docker").Host}}').startswith("unix://")):
        raise RuntimeError("Member return requires local Docker")
    check_container(issuer, address, 8080)
    check_container(redis_id, redis, 6379)
    port = free_port()
    # Keep the issuer and web cookies on different hosts even though both bind to IPv4 loopback.
    origin = f"http://localhost:{port}"
    realm = f"http://{address}/realms/illamhelp"
    client = dict(WEB_AUTH_ORIGIN=origin, WEB_AUTH_CLIENT_SECRET=secrets.token_hex(32))
    username = "member_" + secrets.token_hex(8)
    password = "Aa9!" + secrets.token_hex(24)
    base = {name: os.environ[name] for name in ("PATH", "HOME") if name in os.environ}
    web = dict(base, **client, WEB_AUTH_ISSUER=realm, WEB_AUTH_REDIS_URL=f"redis://{redis}",
               WEB_AUTH_API_URL=f"http://127.0.0.1:{api_port}/api", NEXT_TELEMETRY_DISABLED="1")
    runner = dict(base, ILLAMHELP_RETURN_ORIGIN=origin, ILLAMHELP_RETURN_ISSUER=realm,
                  ILLAMHELP_RETURN_USER=username, ILLAMHELP_RETURN_PASSWORD=password)
    if mailbox is not None:
        check_container(issuer, mailbox, 8025)
        web["WEB_AUTH_PASSWORD_RESET"] = "true"
        runner["ILLAMHELP_RETURN_MAILBOX"] = "http://" + mailbox
    try:
        provision(issuer, client, username, password, recovery=mailbox is not None)
        if verification:
            short_verification_window(issuer, address, mailbox)
            runner["ILLAMHELP_VERIFICATION_API"] = web["WEB_AUTH_API_URL"]
        server = subprocess.Popen(["node", "node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1",
                                   "-p", str(port)], cwd=WEB, env=web, stdout=subprocess.DEVNULL,
                                  stderr=subprocess.STDOUT)
    except (OSError, subprocess.SubprocessError):
        raise RuntimeError("Member return failed during fixture setup.") from None

    def ready():
        if server.poll() is not None:
            raise RuntimeError("Member return failed during web startup.")
        return request(port, "/auth/login")[0] == 200

    try:
        wait_until(ready, 40)
        browser(runner)
    except (OSError, HTTPException, subprocess.SubprocessError):
        raise RuntimeError("Member return failed during browser check.") from None
    finally:
        stop(server)
    print(PASSED.decode())
    if mailbox is not None:
        print("Hosted password recovery passed on Chromium and WebKit with local mail capture.")
    if verification:
        print("Verification expiry, resend, session isolation and replay passed on Chromium and WebKit.")
