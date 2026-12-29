"""Launch the local API with its declared settings from the project's dotenv file."""
import os
import re
import shutil
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
settings = (root / "api-java/src/main/resources/application.yml").read_text()
keys = set(re.findall(r"\$\{([A-Z][A-Z0-9_]*)", settings))
env = os.environ.copy()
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
