"""TC-LNG-004-A. Verify local callback fixture boundaries without accounts or network access."""
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "overload"))
import member_return as fixture
sys.path.pop(0)


class MemberReturnTest(unittest.TestCase):
    def test_rejects_missing_build_and_local_configuration_including_symlinks(self):
        with TemporaryDirectory() as folder, patch.object(fixture, "WEB", Path(folder)):
            with self.assertRaisesRegex(RuntimeError, "production web"):
                fixture.require_production_web()
            for file in (".next/BUILD_ID", "node_modules/next/dist/bin/next"):
                target = Path(folder) / file
                target.parent.mkdir(parents=True)
                target.touch()
            fixture.require_production_web()
            for name in (".env", ".env.local", ".env.production", ".env.production.local"):
                dotenv = Path(folder) / name
                dotenv.symlink_to(Path(folder) / "missing")
                with self.assertRaisesRegex(RuntimeError, "isolated"):
                    fixture.require_production_web()
                dotenv.unlink()

    def test_accepts_only_own_ephemeral_loopback_container(self):
        cid = "b" * 64
        address = "127.0.0.1:8181"
        value = cid + " true true staff-renewal"
        with patch.object(fixture, "docker", side_effect=[value, address]):
            fixture.check_container(cid, address, 8080)
        for actual, binding in ((value.replace("true", "false"), address), (value, "127.0.0.1:8182"),
                                (value, "0.0.0.0:8181"), (value.replace("staff-renewal", "other"), address)):
            with patch.object(fixture, "docker", side_effect=[actual, binding]), self.assertRaises(RuntimeError):
                fixture.check_container(cid, address, 8080)

    def test_browser_reports_only_a_known_stage_and_requires_exact_success(self):
        with patch.object(fixture.subprocess, "Popen") as start:
            process = start.return_value.__enter__.return_value
            process.returncode = 0
            process.communicate.return_value = fixture.PASSED + b"\n", b""
            fixture.browser({})
            for code, stdout, detail, result in [
                (1, fixture.PASSED, "issuer form", "issuer form"),
                (1, b"", "private-marker", "browser check"),
                (0, b"", "private-marker", "browser check"),
                (0, b"private-marker\n" + fixture.PASSED, "private-marker", "browser check"),
            ]:
                process.returncode = code
                process.communicate.return_value = stdout, f"Member return failed during {detail}.".encode()
                with self.assertRaises(RuntimeError) as failure:
                    fixture.browser({})
                self.assertEqual(str(failure.exception), f"Member return failed during {result}.")

    def test_issuer_bootstrap_uses_stdin_and_omits_unrelated_settings(self):
        client = {"WEB_AUTH_ORIGIN": "http://localhost:8181", "WEB_AUTH_CLIENT_SECRET": "private-marker"}
        with patch.dict(os.environ, KEYCLOAK_SMTP_CONFIG="ignored"), patch.object(fixture.subprocess, "run") as run:
            fixture.provision("issuer", client, "member", "private-marker")
        first, second = run.call_args_list
        self.assertNotIn("private-marker", str(first.args) + str(second.args))
        self.assertNotIn("KEYCLOAK_SMTP_CONFIG", first.kwargs["env"])
        self.assertNotIn("WEB_AUTH_CLIENT_SECRET", second.kwargs["env"])
        self.assertEqual(first.kwargs["input"], fixture.PROVISION.read_bytes())
        self.assertIn(b"private-marker", second.kwargs["input"])
