"""Launch the local API with its declared settings from the project's dotenv file."""
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import quote

root = Path(__file__).resolve().parents[1]
settings = (root / "api-java/src/main/resources/application.yml").read_text()
keys = set(re.findall(r"\$\{([A-Z][A-Z0-9_]*)", settings))
env = os.environ.copy()
lite = sys.argv[1:2] == ["--lite"]
if lite:
    sys.argv.pop(1)
    # Do not inherit Spring overrides, credentials or remote endpoints from a
    # previous shell session. The API starts retention workers on launch.
    env = {k: env[k] for k in ("HOME", "PATH", "LANG", "TMPDIR", "JAVA_HOME", "USER") if k in env}
    keys = {
        "POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_DB", "PROFILE_PII_ENCRYPTION_KEY",
        "REDIS_PASSWORD", "NATS_USER", "NATS_PASSWORD", "MEDIA_ACCESS_KEY", "MEDIA_SECRET_KEY",
        "MINIO_REGION", "MINIO_BUCKET_QUARANTINE", "MINIO_BUCKET_APPROVED", "MINIO_BUCKET_PRIVATE",
        "KEYCLOAK_REALM", "KEYCLOAK_CLIENT_ID", "KEYCLOAK_SERVICE_SECRET",
        "VIDEO_FFMPEG_EXECUTABLE", "VIDEO_FFPROBE_EXECUTABLE", "PHOTO_OCR_EXECUTABLE",
        "VIDEO_WHISPER_EXECUTABLE", "VIDEO_WHISPER_MODEL", "MEDIA_VISUAL_EXECUTABLE",
    }
for name in tuple(env):
    if name.startswith(("E2E_ADMIN_", "E2E_SUPERVISOR_")) or name in (
        "ADMIN_ACCESS_TOKEN", "SUPERVISOR_ACCESS_TOKEN", "PROVIDER_ACCESS_TOKEN", "SEEKER_ACCESS_TOKEN"
    ):
        del env[name]
for name in ("KEYCLOAK_ADMIN", "KEYCLOAK_ADMIN_PASSWORD", "KC_BOOTSTRAP_ADMIN_USERNAME",
             "KC_BOOTSTRAP_ADMIN_PASSWORD", "MINIO_ROOT_USER", "MINIO_ROOT_PASSWORD"):
    env.pop(name, None)
dotenv = root / ".env"
if dotenv.is_file():
    for line in dotenv.read_text().splitlines():
        key, _, value = line.partition("=")
        if key.strip() in keys:
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
                value = value[1:-1]
            env.setdefault(key.strip(), value)

if lite:
    if os.getenv("DOCKER_HOST") or not subprocess.check_output(
        ["docker", "context", "inspect", "--format", '{{(index .Endpoints "docker").Host}}'], text=True
    ).startswith("unix://"):
        sys.exit("Use a local Docker context for lightweight development.")

    # Resolve only the ports actually published by the lightweight containers.
    # In particular MINIO_HOST_PORT can differ from the regular API's endpoint.
    def port(service, internal):
        name = f"illamhelp-lite-{service}"
        template = ('{{index .Config.Labels "com.docker.compose.project"}} '
                    '{{index .Config.Labels "com.docker.compose.service"}} '
                    '{{range index .NetworkSettings.Ports "%d/tcp"}}{{.HostIp}}:{{.HostPort}} {{end}}' % internal)
        result = subprocess.check_output(
            ["docker", "inspect", "--type", "container", "--format", template, name], text=True)
        project, _, binding = result.partition(" ")
        label, _, binding = binding.partition(" ")
        if project != "illamhelp-lite" or label != service:
            sys.exit(f"Unexpected project or service for {name}.")
        binding = binding.strip()
        if not re.fullmatch(r"127\.0\.0\.1:[0-9]+", binding):
            sys.exit(f"Expected a single loopback port for {name}.")
        return binding.split(":")[1]

    database = env.get("POSTGRES_DB", "")
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", database):
        sys.exit("Set POSTGRES_DB to the local Compose database name.")
    env.update(
        DATABASE_URL=f"jdbc:postgresql://127.0.0.1:{port('postgres', 5432)}/{database}",
        REDIS_URL=f"redis://:{quote(env['REDIS_PASSWORD'], safe='')}@127.0.0.1:{port('redis', 6379)}",
        NATS_URL=f"nats://127.0.0.1:{port('nats', 4222)}",
        MINIO_ENDPOINT=f"http://127.0.0.1:{port('minio', 9000)}",
        KEYCLOAK_URL=f"http://127.0.0.1:{port('keycloak', 8080)}",
        OPA_URL=f"http://127.0.0.1:{port('opa', 8181)}",
        CLAMAV_PORT=port('clamav', 3310),
        OPENSEARCH_ENABLED="false", JOB_SEARCH_PROVIDER="postgresql",
        JAVA_TOOL_OPTIONS="-XX:ActiveProcessorCount=2 -Xmx512m",
    )

# Host development only. An explicit empty setting keeps the corresponding tool disabled.
env.setdefault("CLAMAV_HOST", "127.0.0.1")
for tool in ("ffmpeg", "ffprobe"):
    key = f"VIDEO_{tool.upper()}_EXECUTABLE"
    if key not in env and (binary := shutil.which(tool)):
        env[key] = str(Path(binary).absolute())

if sys.argv[1:] == ["--check-media-tools"]:
    if not env["CLAMAV_HOST"].strip():
        print("CLAMAV_HOST is empty. Media will stay private until the scanner is configured.")
    for tool in ("ffmpeg", "ffprobe"):
        key = f"VIDEO_{tool.upper()}_EXECUTABLE"
        if not shutil.which(env.get(key, "")):
            print(f"Video review needs {tool}. Install it or set {key} to its executable path.")
    sys.exit(0)

os.execvpe(sys.argv[1], sys.argv[1:], env)
