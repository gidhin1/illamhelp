"""Guard the read-only card measurement and its regression verdict."""
import importlib.util
import json
import secrets
import sys
from pathlib import Path
import unittest
from unittest.mock import Mock, call, patch

spec = importlib.util.spec_from_file_location("plans", Path(__file__).parents[1] / "postgres/card_growth.py")
plans = importlib.util.module_from_spec(spec)
spec.loader.exec_module(plans)
cache_spec = importlib.util.spec_from_file_location("cache", Path(__file__).parents[1] / "postgres/card_cache.py")
cache = importlib.util.module_from_spec(cache_spec)
with patch.dict(sys.modules, {"card_growth": plans}):
    cache_spec.loader.exec_module(cache)


fixture_spec = importlib.util.spec_from_file_location("cards", Path(__file__).parents[1] / "fixtures/card_growth.py")
fixture = importlib.util.module_from_spec(fixture_spec)
sys.path.insert(0, str(Path(__file__).parents[1] / "fixtures"))
import verified_member
fixture_spec.loader.exec_module(fixture)
sys.path.pop(0)


class CardGrowthTest(unittest.TestCase):
    def test_query_matrix_tracks_the_repository_and_page_boundary(self):  # TC-NFR-007-A
        for inventory in [100, 1000]:
            sql, samples = plans.profile(inventory)
            self.assertIn("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY", sql)
            self.assertTrue(sql.endswith("ROLLBACK;"))
            self.assertEqual(sql.count(plans.EXPLAIN), len(samples))
            for repeat in (False, True):
                for listing, stage in [("discover", "authority"), ("workers", "hydration")]:
                    pages = [(size, offset) for tab, size, again, offset, name, _ in samples
                             if tab == listing and name == stage and again == repeat]
                    self.assertEqual(pages, [(1, 0), (10, 0), (25, 0), (25, 20)])

    def test_temporary_login_never_uses_an_existing_account_or_file(self):  # TC-NFR-007-A
        name, password = "qa" + secrets.token_hex(5), "Qa" + secrets.token_hex(12) + "3"
        with patch.dict(fixture.os.environ, {}, clear=True):
            for key, value in (("PW_LIST_QA_USER", "unrelated"), ("PW_LIST_QA_PASSWORD", password)):
                fixture.os.environ[key] = value
                with self.assertRaisesRegex(ValueError, "temporary card fixture"):
                    fixture.credentials()
            fixture.os.environ["PW_LIST_QA_USER"] = name
            with patch.object(verified_member, "HTTPConnection") as connect, \
                    patch.object(verified_member.subprocess, "run") as verify, \
                    patch("builtins.open", side_effect=AssertionError):
                client = connect.return_value
                receipt, login = Mock(status=202), Mock(status=201)
                receipt.read.return_value = b'{"code":"EMAIL_VERIFICATION_REQUIRED"}'
                login.read.return_value = b'{"accessToken":"test-session"}'
                client.getresponse.side_effect = [receipt, login]
                verify.side_effect = lambda *args, **kwargs: self.assertEqual(client.request.call_count, 1)
                fixture.register(4011, *fixture.credentials())
                self.assertEqual(connect.call_args_list, [call("127.0.0.1", 4011, timeout=20)] * 2)
                signup, signin = client.request.call_args_list
                self.assertEqual(signup.args[:2], ("POST", "/api/auth/register"))
                self.assertEqual(json.loads(signup.args[2])["username"], name)
                self.assertEqual(json.loads(signup.args[2])["email"], name + "@example.test")
                verify.assert_called_once_with(["node", str(Path(verified_member.__file__).with_name("verify-email.mjs")),
                                                name + "@example.test"], check=True, timeout=45)
                self.assertEqual(signin.args[:2], ("POST", "/api/auth/login"))
                self.assertEqual(json.loads(signin.args[2]), {"username": name, "password": password})

    def test_never_sign_in_after_unexpected_registration_or_failed_verification(self):
        with patch.object(verified_member, "HTTPConnection") as connect, \
                patch.object(verified_member.subprocess, "run", side_effect=RuntimeError("no delivery")) as verify:
            client = connect.return_value
            response = client.getresponse.return_value
            for status, body, failure, verifies in [
                (201, b'{"accessToken":"unverified"}', ValueError, 0),
                (202, b'{"code":"EMAIL_VERIFICATION_REQUIRED","refreshToken":"unverified"}', ValueError, 0),
                (202, b'{"code":"EMAIL_VERIFICATION_REQUIRED"}', RuntimeError, 1),
            ]:
                client.request.reset_mock()
                response.status, response.read.return_value = status, body
                with self.assertRaises(failure):
                    fixture.register(4011, "qa" + secrets.token_hex(5), "synthetic")
                self.assertEqual(client.request.call_count, 1)
                self.assertEqual(verify.call_count, verifies)

    def test_shared_buffer_check_requires_the_disposable_container(self):  # TC-NFR-007-A
        with patch.dict(cache.os.environ, {}, clear=True), patch.object(cache.subprocess, "check_output") as docker:
            with self.assertRaisesRegex(ValueError, "workspace fixture"):
                cache.workspace()
            docker.assert_not_called()
            cache.os.environ.update(P13_DB="a" * 64, PEOPLE_TEST_DB_PORT="5432")
            docker.side_effect = ["unix:///local", "a" * 64 + " true true other"]
            with self.assertRaisesRegex(ValueError, "PostgreSQL container"):
                cache.workspace()
            self.assertEqual(docker.call_count, 2)

    def test_cache_evidence_rejects_warmed_copies_and_missing_reads(self):  # TC-NFR-007-A
        def execute(database, sql, **options):
            if database == "card_seed" and "SELECT (SELECT count(*) FROM jobs)" in sql:
                return inventory
            if "FROM pg_buffercache" in sql:
                return resident
            if database.startswith("cards_"):
                self.assertNotIn("SELECT count(*) FROM jobs", sql)
            return ""

        inventory = "36|36|36|36"
        with self.assertRaisesRegex(ValueError, "Unexpected inventory"):
            next(cache.measure(execute))
        inventory = "100|100|36|36"
        resident = "1"
        with self.assertRaisesRegex(ValueError, "resident shared buffers"):
            next(cache.measure(execute))
        resident = "0"
        with patch.object(cache, "summarize", return_value=[{"shared_reads": 0, "repeat": False},
                                                           {"shared_reads": 1, "repeat": True}]):
            with self.assertRaisesRegex(ValueError, "No first-pass"):
                next(cache.measure(execute))

    def test_worker_plan_detects_directory_walk_and_omits_identifiers(self):  # TC-NFR-007-A
        scan = {"Node Type": "Seq Scan", "Relation Name": "private-test-table", "Filter": "private-query",
                "Actual Rows": 25, "Actual Loops": 1, "Rows Removed by Filter": 976}
        plan = {"Node Type": "Nested Loop", "Actual Rows": 25, "Shared Hit Blocks": 8,
                "Shared Read Blocks": 2, "Plans": [scan]}
        sample = [("workers", 25, False, 0, "hydration", 25)]

        def check():
            return plans.summarize(json.dumps([{"Plan": plan, "Execution Time": 4}]), sample, 1000)

        with self.assertRaisesRegex(ValueError, "entire test inventory"):
            check()
        scan.update({"Node Type": "Index Scan", "Actual Rows": 1, "Actual Loops": 25, "Rows Removed by Filter": 0})
        report = check()
        self.assertEqual(report[0]["examined"], 25)
        self.assertNotIn("private", json.dumps(report))
        plan["Actual Rows"] = 24
        with self.assertRaisesRegex(ValueError, "did not return 25 rows"):
            check()
