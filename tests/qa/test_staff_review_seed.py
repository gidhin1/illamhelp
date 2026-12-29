"""SCR-042 uses only the two named identities from the disposable staff wrapper."""
import importlib.util
import os
from pathlib import Path
import unittest
from unittest.mock import patch
from uuid import uuid4


spec = importlib.util.spec_from_file_location("staff_review", Path(__file__).resolve().parents[1] / "fixtures/staff_review.py")
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)


class StaffReviewSeedTest(unittest.TestCase):
    def setUp(self):
        self.environment = {
            "STAFF_FIXTURE_DB_CONTAINER": "staff-review-test",
            "P12_STORE": "f" * 64,
            "MEDIA_ACCESS_KEY": "fixture-media",
            "E2E_ADMIN_USER_ID": str(uuid4()),
            "E2E_ADMIN_USERNAME": "ops_admin_" + "a" * 16,
            "E2E_SUPERVISOR_USER_ID": str(uuid4()),
            "E2E_SUPERVISOR_USERNAME": "ops_supervisor_" + "b" * 16,
        }

    def test_unknown_accounts_and_reused_id_fail_before_docker(self):
        for change in [
            {"E2E_SUPERVISOR_USER_ID": self.environment["E2E_ADMIN_USER_ID"]},
            {"E2E_ADMIN_USER_ID": "not-a-uuid"},
            {"E2E_SUPERVISOR_USERNAME": "other"},
            {"E2E_ADMIN_USERNAME": ""},
            {"STAFF_FIXTURE_DB_CONTAINER": "--wrong-target"},
        ]:
            with self.subTest(keys=list(change)), patch.dict(os.environ, self.environment | change, clear=True), \
                    patch.object(fixture.subprocess, "check_output") as run:
                with self.assertRaises(ValueError):
                    fixture.provision()
                run.assert_not_called()

    def test_mismatched_database_stops_before_upload(self):
        with patch.dict(os.environ, self.environment, clear=True), patch.object(fixture, "sql", return_value="f") as sql, \
                patch.object(fixture, "upload") as upload:
            with self.assertRaisesRegex(ValueError, "two generated staff"):
                fixture.provision()
            sql.assert_called_once_with("staff-review-test", fixture.STAFF_CHECK, **fixture.staff_identities())
            upload.assert_not_called()

    def test_recheck_identities_before_seeding_assigned_requests(self):
        with patch.dict(os.environ, self.environment, clear=True), patch.object(fixture, "sql", return_value="t") as sql, \
                patch.object(fixture, "upload", return_value={"etag": "synthetic", "versionID": "fixture"}), \
                patch("builtins.print"):
            fixture.provision()
            self.assertEqual(sql.call_count, 2)
            seed = sql.call_args.args[1]
            self.assertLess(seed.index("LOCK TABLE users"), seed.index(fixture.STAFF_CHECK))
            self.assertLess(seed.index(fixture.STAFF_CHECK), seed.index("INSERT INTO users"))
            self.assertIn("assigned_verifier_user_id", seed)
            self.assertIn("stamp, :'admin_id'", seed)
            for field, expected in fixture.staff_identities().items():
                self.assertEqual(sql.call_args.kwargs[field], expected)
