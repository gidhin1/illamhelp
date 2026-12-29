"""Keep Bruno's automatic identity review on a disposable local API."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
COLLECTION = ROOT / "bruno" / "illamhelp-api"


class BrunoFixtureTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        for name, code in [
            ("curl", 'echo "$@" >> "$HOME/calls"\necho "${STATUS:-200}"'),
            ("bru", 'echo "$@" >> "$HOME/calls"'),
        ]:
            binary = self.root / name
            binary.write_text("#!/bin/sh\n" + code + "\n")
            binary.chmod(0o700)
        self.env = {
            "HOME": str(self.root),
            "PATH": str(self.root) + os.pathsep + os.environ["PATH"],
            "BRU_BIN": str(self.root / "bru"),
            "BRUNO_USER_CACHE_FILE": str(self.root / "users"),
            "MEDIA_ID": "synthetic-document",
        }
        for role in ("SEEKER", "PROVIDER", "ADMIN"):
            self.env[role + "_ACCESS_TOKEN"] = "eyJhbGciOiJ0ZXN0In0.e30.synthetic"

    def run_runner(self, **overrides):
        return subprocess.run(
            ["bash", ROOT / "scripts/run-bruno-e2e.sh"], cwd=self.root,
            env={**self.env, **overrides}, text=True, capture_output=True, timeout=10,
        )

    def test_refuses_remote_or_malformed_api_before_any_request(self):
        for url in (
            "https://example.invalid/api", "http://example.invalid:4000/api",
            "http://localhost.example.invalid:4000/api", "http://127.0.0.1:4000@example.invalid/api",
            "http://localhost:0/api", "http://localhost:65536/api",
            "http://127.0.0.1:4000/api?other", "http://localhost:4000/api/extra",
        ):
            with self.subTest(url=url):
                result = self.run_runner(BRUNO_BASE_URL=url)
                self.assertEqual(result.returncode, 1)
                self.assertIn("BRUNO_BASE_URL", result.stderr)
                self.assertFalse((self.root / "calls").exists())
                self.assertFalse((self.root / "users").exists())

    def test_refuses_remote_password_login_even_in_login_only_mode(self):
        result = self.run_runner(
            BRUNO_BASE_URL="http://example.invalid:4000/api", BRUNO_LOGIN_ONLY="true",
            SEEKER_ACCESS_TOKEN="", SEEKER_USERNAME="fixture", SEEKER_PASSWORD="synthetic",
        )
        self.assertEqual(result.returncode, 1)
        self.assertIn("BRUNO_BASE_URL", result.stderr)
        self.assertFalse((self.root / "calls").exists())

    def test_redirected_health_check_stops_before_token_validation(self):
        result = self.run_runner(STATUS="307")
        self.assertEqual(result.returncode, 1)
        health, = (self.root / "calls").read_text().splitlines()
        self.assertIn("http://localhost:4000/api/health", health)
        self.assertNotIn("Authorization", health)

    def test_loopback_tokens_and_existing_media_run_directly(self):
        for url in ("http://localhost:4000/api", "http://127.0.0.1:65535/api"):
            with self.subTest(url=url):
                calls = self.root / "calls"
                calls.write_text("")
                result = self.run_runner(BRUNO_BASE_URL=url)
                self.assertEqual(result.returncode, 0, result.stderr)
                health, seeker, provider, admin, bru = calls.read_text().splitlines()
                self.assertIn(url + "/health", health)
                for request in (seeker, provider, admin):
                    self.assertIn(url + "/auth/me", request)
                    self.assertTrue(request.startswith("--disable --noproxy * "))
                self.assertIn("--noproxy", bru.split())
                self.assertIn("baseUrl=" + url, bru.split())
                self.assertIn("mediaId=synthetic-document", bru.split())

    def test_collection_checks_resolved_url_and_disables_redirects(self):
        # Exercise the collection hook without requiring Bruno in the offline QA suite.
        hook = (COLLECTION / "collection.bru").read_text().removeprefix("script:pre-request ")
        script = "function guard(req, bru) " + hook + """
            const assert = require('node:assert/strict');
            function check(baseUrl) {
              let redirects;
              guard({
                getUrl: () => '{{baseUrl}}/admin/oversight/verifications/test/review',
                setMaxRedirects: value => { redirects = value; },
              }, { interpolate: url => url.replace('{{baseUrl}}', baseUrl) });
              return redirects;
            }
            assert.equal(check('http://localhost:4000/api'), 0);
            assert.equal(check('http://127.0.0.1:65535/api'), 0);
            assert.throws(() => check('http://example.invalid:4000/api'), /loopback/);
            assert.throws(() => check('http://localhost:4000@example.invalid/api'), /loopback/);
            assert.throws(() => check('http://127.0.0.1:65536/api'), /loopback/);
        """
        subprocess.run(["node", "-e", script], cwd=self.root,
                       env={"PATH": os.environ["PATH"]}, check=True, timeout=10)
