"""Exercise staff renewal against a fresh loopback realm, never the development stack."""
import argparse
import contextlib
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import tempfile

from issuer_login import OPTIONAL_REALM, check_login, check_recovery
from member_return import check_container, check_member_return, require_production_web
from rehearse import POSTGRES, REDIS, docker, free_port, probe, stop, wait_until

ROOT = Path(__file__).resolve().parents[2]
THEME = ROOT / "charts/illamhelp-local-infra/files/keycloak/themes/illamhelp/login"


def start(cleanup, image, port, *args, secrets_env=None, command=()):
    command_line = ["docker", "run", "--rm", "-d", "--label", "illamhelp.fixture=staff-renewal",
                    "-p", f"127.0.0.1::{port}", *args]
    for name in secrets_env or {}:
        command_line.extend(["-e", name])
    cid = subprocess.check_output([*command_line, image, *command], text=True,
                                  env={**os.environ, **(secrets_env or {})}).strip()
    if not re.fullmatch("[0-9a-f]{64}", cid):
        raise RuntimeError("Expected the ID of a fresh container")
    cleanup.callback(docker, "stop", cid)
    address = docker("port", cid, f"{port}/tcp")
    if not re.fullmatch(r"127\.0\.0\.1:[0-9]+", address):
        raise RuntimeError("Fixture must be bound to loopback only")
    return cid, address


def capture_mail(cleanup, issuer):
    # The mail catcher shares only the temporary issuer's network namespace.
    # Publish its read API on an ephemeral loopback port. Never publish SMTP.
    mailbox = docker("port", issuer, "8025/tcp")
    check_container(issuer, mailbox, 8025)
    chart = (ROOT / "charts/illamhelp-local-infra/values.yaml").read_text()
    image, = re.findall(r"^  image: (axllent/mailpit:\S+@sha256:[a-f0-9]{64})$", chart, re.M)
    cid = docker("run", "--rm", "-d", "--label", "illamhelp.fixture=staff-renewal",
                 "--network", "container:" + issuer, "-e", "MP_SMTP_BIND_ADDR=127.0.0.1:1025", image)
    if not re.fullmatch(r"[0-9a-f]{64}", cid):
        raise RuntimeError("Expected a fresh mail catcher")
    cleanup.callback(docker, "stop", cid)
    return mailbox


def run(jar, measure_bearer=False, member_return=False, member_recovery=False, staff_layouts=False, member_verification=False):
    member_recovery = member_recovery or member_verification
    member_return = member_return or member_recovery
    if member_return:
        require_production_web()
    if (not jar.is_file() or not os.environ.get("DOCKER_HOST", "unix://").startswith("unix://") or
            not docker("context", "inspect", "--format", '{{(index .Endpoints "docker").Host}}').startswith("unix://")):
        raise RuntimeError("Supply a packaged API and a local Docker context")
    compose = (ROOT / "infra/docker-compose.yml").read_text()
    image, = re.findall(r"^\s*image: (quay.io/keycloak/keycloak:\S+@sha256:[0-9a-f]{64})$", compose, re.M)
    with contextlib.ExitStack() as cleanup:
        work = Path(cleanup.enter_context(tempfile.TemporaryDirectory(prefix="illamhelp-staff-")))
        # Isolate the non-secret account receipt. Credentials stay in the
        # environment of the processes that need them, never in a dotenv file.
        for path in ("scripts/keycloak-dev-bootstrap.sh", "scripts/e2e-admin-setup.sh",
                     "scripts/e2e-admin-cleanup.sh", "scripts/run-with-e2e-admin-env.sh",
                     "scripts/e2e-staff-fixture.sh",
                     "charts/illamhelp-local-infra/files/configure-staff.sh",
                     "charts/illamhelp-local-infra/files/configure-identity-service.sh"):
            (work / path).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / path, work / path)
        secret = secrets.token_hex(24)
        # Mirror the two Compose mounts. No other local templates may affect the rendered form.
        mounts = []
        for filename in ("theme.properties", "messages/messages_en.properties"):
            target = f"/opt/keycloak/themes/illamhelp/login/{filename}"
            mounts.extend(["--mount", f"type=bind,src={THEME / filename},dst={target},readonly"])
        if member_recovery:
            mounts.extend(["-p", "127.0.0.1::8025"])
        issuer, address = start(cleanup, image, 8080, "-e", "KC_BOOTSTRAP_ADMIN_USERNAME=fixture-admin", *mounts,
                                secrets_env={"KC_BOOTSTRAP_ADMIN_PASSWORD": secrets.token_hex(24)},
                                command=("start-dev",))
        env = {k: os.environ[k] for k in ("PATH", "HOME", "JAVA_HOME") if k in os.environ}
        env.update(ILLAMHELP_STAFF_FIXTURE_ID=issuer, KEYCLOAK_CONTAINER_NAME=issuer,
                   KEYCLOAK_REALM="illamhelp", KEYCLOAK_CLIENT_ID="illamhelp-api",
                   KEYCLOAK_URL=f"http://{address}", E2E_ADMIN_STATE_FILE=str(work / ".cache/e2e-admin-state.env"))
        # Keep issuer and credential provisioning output out of test logs.
        subprocess.run(["bash", "scripts/keycloak-dev-bootstrap.sh"], cwd=work,
                       env=dict(env, KEYCLOAK_SERVICE_SECRET=secret),
                       stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT, check=True, timeout=240)
        issuer_port = int(address.split(":")[1])
        messages = THEME / "messages/messages_en.properties"
        check_login(issuer_port, messages)
        # Exercise optional controls in a separate empty realm in this fixture only.
        # A second built-in locale exposes the menu. Only English is checked.
        subprocess.run(["docker", "exec", issuer, "/opt/keycloak/bin/kcadm.sh", "create", "realms",
                        "-s", f"realm={OPTIONAL_REALM}", "-s", "enabled=true", "-s", "loginTheme=illamhelp",
                        "-s", "registrationAllowed=true", "-s", "resetPasswordAllowed=true",
                        "-s", "internationalizationEnabled=true", "-s", "defaultLocale=en",
                        "-s", 'supportedLocales=["en","de"]', "--server", "http://localhost:8080"],
                       stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT, check=True, timeout=30)
        check_login(issuer_port, messages, optional=True)
        check_recovery(issuer_port, messages)
        print("Issuer login and recovery forms passed across two fixture realms.")
        password = secrets.token_hex(24)
        db, pg = start(cleanup, POSTGRES, 5432, "--label", f"illamhelp.staff-issuer={issuer}",
                       secrets_env={"POSTGRES_PASSWORD": password})
        redis_id, redis = start(cleanup, REDIS, 6379)
        wait_until(lambda: subprocess.run(["docker", "exec", db, "pg_isready", "-h", "127.0.0.1",
                   "-U", "postgres"], stdout=subprocess.DEVNULL).returncode == 0, 35)
        port = free_port()
        env["PW_ADMIN_API_BASE_URL"] = f"http://127.0.0.1:{port}/api"
        api = dict(env, KEYCLOAK_ISSUER_URI=f"http://{address}/realms/illamhelp", KEYCLOAK_SERVICE_SECRET=secret,
                   PORT=str(port), SERVER_ADDRESS="127.0.0.1", GRPC_PORT="0", SPRING_GRPC_SERVER_ADDRESS="127.0.0.1:0",
                   DATABASE_URL=f"jdbc:postgresql://{pg}/postgres", POSTGRES_PASSWORD=password,
                   REDIS_URL=f"redis://{redis}", PROFILE_PII_ENCRYPTION_KEY=secrets.token_hex(24),
                   OPENSEARCH_ENABLED="false", OUTBOX_ENABLED="false", CLEANUP_WORKER_ENABLED="false",
                   MEDIA_MODERATION_WORKER_ENABLED="false")
        if staff_layouts:
            api["CORS_ORIGINS"] = "http://127.0.0.1:3412"
        process = subprocess.Popen(["java", "-Xmx384m", "-jar", str(jar)], env=api, cwd=work,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
        cleanup.callback(stop, process)

        def ready():
            if process.poll() is not None:
                raise RuntimeError("Disposable API stopped during startup")
            return probe(port) == 200

        wait_until(ready, 60)
        if member_return:
            mailbox = capture_mail(cleanup, issuer) if member_recovery else None
            check_member_return(issuer, address, redis_id, redis, port, mailbox=mailbox,
                                verification=member_verification)
        env["STAFF_POSTGRES_ID"] = db
        if staff_layouts:
            # The build gets no staff credentials. The existing wrapper supplies
            # a short-lived identity only to the separate UI check for each engine.
            layout_env = dict(env, STAFF_LAYOUT_WRAPPER=str(work / "scripts/run-with-e2e-admin-env.sh"),
                              TMPDIR=os.environ.get("TMPDIR", "/tmp"), LANG=os.environ.get("LANG", "C"),
                              COREPACK_ENABLE_NETWORK="0", NEXT_TELEMETRY_DISABLED="1",
                              NPM_CONFIG_USERCONFIG=os.devnull, NPM_CONFIG_GLOBALCONFIG=os.devnull)
            if os.environ.get("COREPACK_HOME"):
                layout_env["COREPACK_HOME"] = os.environ["COREPACK_HOME"]
            subprocess.run(["bash", "scripts/check-language-layouts.sh", "--isolated"], cwd=ROOT,
                           env=layout_env, check=True)
        # Use a separate disposable MFA identity for each source of revocation.
        for source in ("application", "issuer"):
            fixture = dict(env, STAFF_ROLE_SOURCE=source)
            if source == "issuer" and measure_bearer:
                # The container ID belongs to this run. Never modify a configured external realm.
                subprocess.run(["docker", "exec", issuer, "/opt/keycloak/bin/kcadm.sh", "update",
                                "realms/illamhelp", "-s", "accessTokenLifespan=30",
                                "--server", "http://localhost:8080"],
                               stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT, check=True, timeout=30)
                fixture["STAFF_MEASURE_BEARER"] = "true"
            result = subprocess.run(["bash", str(work / "scripts/run-with-e2e-admin-env.sh"),
                                     "node", "tests/overload/staff_renewal.mjs"], env=fixture, cwd=ROOT,
                                    capture_output=True, text=True, timeout=240)
            if result.returncode:
                detail = re.search(r"^Staff renewal fixture failed during [a-zA-Z0-9 -]+\.$", result.stderr, re.M)
                raise RuntimeError(detail.group() if detail else "Staff provisioning or cleanup failed")
            if fixture.get("STAFF_MEASURE_BEARER"):
                timing = re.search(r"^Bearer probe: last 200 at (?:none|\d+ ms), first 401 at \d+ ms\.$",
                                   result.stdout, re.M)
                if not timing:
                    raise RuntimeError("Missing bearer timing")
                print(timing.group())
            print(f"Staff MFA, {source} role removal and replay denial passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("jar", type=Path)
    parser.add_argument("--measure-bearer", action="store_true",
                        help="Measure the time from issuer role removal until the old bearer receives 401")
    parser.add_argument("--member-return", action="store_true",
                        help="Check the hosted login callback with a production web build and a disposable member")
    parser.add_argument("--member-recovery", action="store_true",
                        help="Include member return and a password reset through a disposable local Mailpit inbox")
    parser.add_argument("--member-verification", action="store_true",
                        help="Include hosted recovery and verification expiry, resend, account isolation and replay")
    parser.add_argument("--staff-layouts", action="store_true",
                        help="Include isolated browser layouts with one disposable staff login per build and engine")
    args = parser.parse_args()
    run(args.jar.resolve(), args.measure_bearer, args.member_return, args.member_recovery, args.staff_layouts,
        args.member_verification)
