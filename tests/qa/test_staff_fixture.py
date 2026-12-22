"""The disposable staff runner must refuse a developer tree before setup or cleanup."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


class StaffFixtureGuardTest(unittest.TestCase):
    def test_refuses_non_fixture_targets_before_docker_or_cleanup(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            scripts = root / "scripts"
            scripts.mkdir()
            for name in ("run-with-e2e-admin-env.sh", "e2e-admin-setup.sh", "keycloak-dev-bootstrap.sh"):
                shutil.copyfile(Path(__file__).resolve().parents[2] / "scripts" / name, scripts / name)
            (scripts / "e2e-admin-cleanup.sh").write_text("touch cleanup-ran\n")
            docker = root / "docker"
            docker.write_text("#!/bin/sh\ntouch docker-ran\nexit 1\n")
            docker.chmod(0o700)
            env_file = root / ".env"
            env_file.write_text("EXAMPLE=preserve\n")
            for fixture, command in [
                ("f" * 64, ["run-with-e2e-admin-env.sh", "true"]),
                ("f" * 64, ["e2e-admin-setup.sh", "--run"]),
                ("invalid", ["run-with-e2e-admin-env.sh", "true"]),
                ("invalid", ["keycloak-dev-bootstrap.sh"]),
            ]:
                with self.subTest(command=command, fixture=fixture):
                    env = dict(PATH=str(root) + os.pathsep + os.environ["PATH"],
                               ILLAMHELP_STAFF_FIXTURE_ID=fixture, KEYCLOAK_CONTAINER_NAME=fixture)
                    result = subprocess.run(["bash", scripts / command[0], *command[1:]], cwd=root,
                                            env=env, capture_output=True, timeout=5)
                    self.assertEqual(result.returncode, 1)
                    self.assertIn(b"Expected", result.stderr)
                    self.assertFalse((root / "docker-ran").exists())
                    self.assertFalse((root / "cleanup-ran").exists())
                    self.assertEqual(env_file.read_text(), "EXAMPLE=preserve\n")
