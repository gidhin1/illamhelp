"""Exercise the local provisioner with synthetic inputs and a kubectl double."""
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest
from urllib.parse import quote


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/k8s-local-secret.sh"


class LocalSecretTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        kubectl = self.root / "kubectl"
        kubectl.write_text(r"""#!/usr/bin/env bash
set -eu
printf '%s\n' "$@" >> "$HOME/$1.args"
if [[ -n "${POSTGRES_PASSWORD-}${MEDIA_SECRET_KEY-}${KEYCLOAK_SERVICE_SECRET-}" ]]; then exit 22; fi
case "$1" in
  create)
    [[ "$2 $3" == 'secret generic' ]]
    echo "$4"
    cat ;;
  apply)
    [[ "$2 $3" == '-f -' ]]
    read -r name
    cat > "$HOME/$name" ;;
  *) exit 1 ;;
esac
""")
        kubectl.chmod(0o700)
        self.values = {key: "fixture-" + key.lower() for key in (
            "POSTGRES_DB", "POSTGRES_USER", "POSTGRES_PASSWORD", "REDIS_PASSWORD", "NATS_USER", "NATS_PASSWORD",
            "MINIO_ROOT_USER", "MINIO_ROOT_PASSWORD", "MEDIA_ACCESS_KEY", "MEDIA_SECRET_KEY",
            "KEYCLOAK_ADMIN", "KEYCLOAK_ADMIN_PASSWORD", "KEYCLOAK_SERVICE_SECRET",
            "PROFILE_PII_ENCRYPTION_KEY", "OPENSEARCH_INITIAL_ADMIN_PASSWORD"
        )}

    def provision(self, *, template="", **overrides):
        config = self.root / "fixture.env"
        values = {**self.values, **overrides}
        if template:
            raw = "\r\n".join(
                f"{key}={values[key]}" if (key := line.partition("=")[0]) in values else line
                for line in template.splitlines()
            )
        else:
            raw = "".join(f"{key}={value}\n" for key, value in values.items())
        config.write_bytes(raw.encode())
        result = subprocess.run(["bash", str(SCRIPT)], cwd=self.root, env={
            "ENV_FILE": str(config), "HOME": str(self.root),
            "PATH": f"{self.root}:{os.environ['PATH']}",
            "K8S_SECRET_NAME": "infra", "K8S_API_SECRET_NAME": "runtime",
            "POSTGRES_PASSWORD": "inherited-fixture",
        }, capture_output=True, text=True, timeout=10)
        for value in values.values():
            if value.startswith("fixture-"):
                self.assertNotIn(value, result.stdout + result.stderr)
        return result

    def test_template_preserves_punctuation_and_keeps_credentials_out_of_arguments(self):
        redis = "fixture-= %+$#&?@/മ"
        media = r"""fixture-don't "expand" $HOME $(touch evaluated) \ =#++"""
        nats = "  fixture-with spaces and equals=a=b  "
        template = (ROOT / ".env.example").read_text() + "\n# Last custom entry\nUNUSED=${PLACEHOLDER}"
        result = self.provision(template=template, MEDIA_SECRET_KEY=media, NATS_PASSWORD=f'"{nats}"',
                                REDIS_PASSWORD=redis, KEYCLOAK_CLIENT_SECRET="'fixture-api=='")
        self.assertEqual(result.returncode, 0, result.stderr)
        runtime = self.contents("runtime")
        self.assertEqual(runtime["NATS_PASSWORD"], nats)
        self.assertEqual(runtime["KEYCLOAK_CLIENT_SECRET"], "fixture-api==")
        self.assertEqual(runtime["MEDIA_SECRET_KEY"], media)
        self.assertEqual(runtime["REDIS_URL"], f"redis://:{quote(redis, safe='')}@illamhelp-redis:6379")
        self.assertEqual(runtime["POSTGRES_PASSWORD"], self.values["POSTGRES_PASSWORD"])
        self.assertNotIn("UNUSED", runtime)
        self.assertFalse((self.root / "evaluated").exists())
        self.assertEqual((self.root / "create.args").read_text().splitlines(), [
            arg for name in ("infra", "runtime")
            for arg in ("create", "secret", "generic", name, "--namespace", "illamhelp",
                        "--from-env-file=/dev/stdin", "--dry-run=client", "-o", "yaml")
        ])
        self.assertEqual((self.root / "apply.args").read_text().splitlines(), ["apply", "-f", "-"] * 2)

    def contents(self, name):
        return dict(line.split("=", 1) for line in (self.root / name).read_text().splitlines())

    def test_postgres_search_needs_no_runtime_search_credentials(self):
        for options in ({}, {"OPENSEARCH_USERNAME": "", "OPENSEARCH_PASSWORD": ""}):
            with self.subTest(options=options):
                result = self.provision(**options)
                self.assertEqual(result.returncode, 0, result.stderr)
                runtime, infra = self.contents("runtime"), self.contents("infra")
                self.assertEqual(set(runtime), {
                    "DATABASE_URL", "POSTGRES_USER", "POSTGRES_PASSWORD", "REDIS_URL",
                    "KEYCLOAK_CLIENT_SECRET", "KEYCLOAK_SERVICE_SECRET", "PROFILE_PII_ENCRYPTION_KEY",
                    "NATS_URL", "NATS_USER", "NATS_PASSWORD", "MEDIA_ACCESS_KEY", "MEDIA_SECRET_KEY"
                })
                for key in ("OPENSEARCH_INITIAL_ADMIN_PASSWORD", "KEYCLOAK_ADMIN_PASSWORD", "MINIO_ROOT_PASSWORD"):
                    self.assertEqual(infra[key], self.values[key])
                    self.assertNotIn(infra[key], runtime.values())
                for key in ("KEYCLOAK_SERVICE_SECRET", "MEDIA_ACCESS_KEY", "MEDIA_SECRET_KEY"):
                    self.assertEqual(runtime[key], self.values[key])
                    self.assertNotIn(key, infra)

    def test_provisioned_search_account_keeps_independent_credentials(self):
        scoped = {"OPENSEARCH_USERNAME": "fixture-search", "OPENSEARCH_PASSWORD": "fixture-scoped=value"}
        result = self.provision(**scoped)
        self.assertEqual(result.returncode, 0, result.stderr)
        runtime, infra = self.contents("runtime"), self.contents("infra")
        for key, value in scoped.items():
            self.assertEqual(runtime[key], value)
            self.assertNotIn(key, infra)
        self.assertNotIn(infra["OPENSEARCH_INITIAL_ADMIN_PASSWORD"], runtime.values())

    def test_unsafe_or_incomplete_values_stop_before_applying_either_secret(self):
        for options in (
            {"OPENSEARCH_USERNAME": "admin"},
            {"OPENSEARCH_USERNAME": "admin", "OPENSEARCH_PASSWORD": "fixture-other"},
            {"OPENSEARCH_USERNAME": "Admin", "OPENSEARCH_PASSWORD": "fixture-other"},
            {"OPENSEARCH_USERNAME": "worker", "OPENSEARCH_PASSWORD": self.values["OPENSEARCH_INITIAL_ADMIN_PASSWORD"]},
            {"OPENSEARCH_USERNAME": "worker"}, {"OPENSEARCH_PASSWORD": "fixture-other"},
            {"MEDIA_ACCESS_KEY": ""}, {"MEDIA_SECRET_KEY": ""}, {"KEYCLOAK_SERVICE_SECRET": ""},
            {"MEDIA_ACCESS_KEY": self.values["MINIO_ROOT_USER"]},
            {"MEDIA_SECRET_KEY": self.values["MINIO_ROOT_PASSWORD"]},
            {"KEYCLOAK_SERVICE_SECRET": self.values["KEYCLOAK_ADMIN_PASSWORD"]},
            {"KEYCLOAK_CLIENT_SECRET": self.values["KEYCLOAK_ADMIN_PASSWORD"]},
            {"POSTGRES_PASSWORD": '"fixture-start\nMEMBER=fixture-end"'},
            {"POSTGRES_PASSWORD": "fixture-start\ncontinued"},
            {"POSTGRES_PASSWORD": "fixture-start\rcontinued"},
            {"POSTGRES_PASSWORD": "fixture-start\x00continued"},
            {"POSTGRES_PASSWORD": "fixture-start\nPOSTGRES_USER=fixture-override"},
        ):
            with self.subTest(options=options):
                self.assertNotEqual(self.provision(**options).returncode, 0)
                self.assertFalse((self.root / "infra").exists())
                self.assertFalse((self.root / "runtime").exists())
