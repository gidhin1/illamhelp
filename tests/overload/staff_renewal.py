"""Exercise staff renewal against a fresh loopback realm, never the development stack."""
import contextlib
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import tempfile

from rehearse import POSTGRES, REDIS, docker, free_port, probe, stop, wait_until

ROOT = Path(__file__).resolve().parents[2]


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


def run(jar):
    if (not jar.is_file() or not os.environ.get("DOCKER_HOST", "unix://").startswith("unix://") or
            not docker("context", "inspect", "--format", '{{(index .Endpoints "docker").Host}}').startswith("unix://")):
        raise RuntimeError("Supply a packaged API and a local Docker context")
    compose = (ROOT / "infra/docker-compose.yml").read_text()
    image, = re.findall(r"^\s*image: (quay.io/keycloak/keycloak:\S+@sha256:[0-9a-f]{64})$", compose, re.M)
    with contextlib.ExitStack() as cleanup:
        work = Path(cleanup.enter_context(tempfile.TemporaryDirectory(prefix="illamhelp-staff-")))
        # The development wrappers write .env and their account receipt beside
        # the scripts. Grant them a clean project root for this one run.
        for path in ("scripts/keycloak-dev-bootstrap.sh", "scripts/e2e-admin-setup.sh",
                     "scripts/e2e-admin-cleanup.sh", "scripts/run-with-e2e-admin-env.sh",
                     "charts/illamhelp-local-infra/files/configure-staff.sh",
                     "charts/illamhelp-local-infra/files/configure-identity-service.sh"):
            (work / path).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / path, work / path)
        secret = secrets.token_hex(24)
        (work / ".env").write_text(f"KEYCLOAK_SERVICE_SECRET={secret}\n")
        issuer, address = start(cleanup, image, 8080, "-e", "KC_BOOTSTRAP_ADMIN_USERNAME=fixture-admin",
                                secrets_env={"KC_BOOTSTRAP_ADMIN_PASSWORD": secrets.token_hex(24)},
                                command=("start-dev",))
        env = {k: os.environ[k] for k in ("PATH", "HOME", "JAVA_HOME") if k in os.environ}
        env.update(ILLAMHELP_STAFF_FIXTURE_ID=issuer, KEYCLOAK_CONTAINER_NAME=issuer,
                   KEYCLOAK_REALM="illamhelp", KEYCLOAK_CLIENT_ID="illamhelp-api",
                   KEYCLOAK_URL=f"http://{address}", E2E_ADMIN_STATE_FILE=str(work / ".cache/e2e-admin-state.env"))
        # Keep issuer and credential provisioning output out of test logs.
        log = cleanup.enter_context(tempfile.TemporaryFile())
        subprocess.run(["bash", "scripts/keycloak-dev-bootstrap.sh"], env=env, cwd=work,
                       stdout=log, stderr=subprocess.STDOUT, check=True, timeout=240)
        password = secrets.token_hex(24)
        db, pg = start(cleanup, POSTGRES, 5432, secrets_env={"POSTGRES_PASSWORD": password})
        _, redis = start(cleanup, REDIS, 6379)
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
        process = subprocess.Popen(["java", "-Xmx384m", "-jar", str(jar)], env=api, cwd=work,
                                   stdout=log, stderr=subprocess.STDOUT)
        cleanup.callback(stop, process)

        def ready():
            if process.poll() is not None:
                raise RuntimeError("Disposable API stopped during startup")
            return probe(port) == 200

        wait_until(ready, 60)
        result = subprocess.run(["bash", str(work / "scripts/run-with-e2e-admin-env.sh"),
                                 "node", "tests/overload/staff_renewal.mjs"], env=env, cwd=ROOT,
                                capture_output=True, text=True, timeout=180)
        if result.returncode:
            detail = re.search(r"^Staff renewal fixture failed during [a-zA-Z0-9 -]+\.$", result.stderr, re.M)
            raise RuntimeError(detail.group() if detail else "Staff provisioning or cleanup failed")
    print("Staff renewal passed with MFA, issuer role removal and replay denial.")


if __name__ == "__main__":
    run(Path(sys.argv[1]).resolve())
