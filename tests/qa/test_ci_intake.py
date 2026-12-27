"""Private CI export, verification, replay and recovery contracts."""
from copy import deepcopy
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from scripts import qa_evidence as evidence, qa_runs as runs


RUN = "ci-88000000000-2"
BUILD = "1" * 40
UTC = "2025-05-01T12:30:45Z"
CASE = "TC-DSC-002-P01"
SECOND = "TC-ALT-005-P01"
PRIVATE = "SYNTHETIC-PRIVATE-0123"


class CIIntakeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalogue = runs._catalogue()

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.root = self.folder / "offline"
        self.source = self.folder / "runner"
        self.output = self.folder / "private"
        self.output.mkdir()
        self.path = self.output / "ci-summary.json"
        self.data = dict(run=RUN, build=BUILD, catalogue=self.catalogue[1], utc=UTC,
                         stats=dict(total=4, unmapped=1, failed=1, skipped=1, blocked=1),
                         observations=[
                             dict(case=CASE, result="Fail", attempt=1, fingerprint="a"*64),
                             dict(case=CASE, result="Pass", attempt=2, fingerprint="a"*64),
                             dict(case=SECOND, result="Not run", attempt=1, fingerprint="b"*64),
                             dict(case=None, result="Blocked", attempt=1, fingerprint="c"*64)])
        cache = patch.object(runs, "_catalogue", return_value=self.catalogue)
        cache.start()
        self.addCleanup(cache.stop)

    def receive(self, data):
        self.path.write_text(json.dumps(data), encoding="utf-8")
        return evidence.receive(self.root, self.path)

    def export(self, event=None):
        event_file = self.folder / "event.json"
        repo = {"private": True, "full_name": evidence.gh.REPO, "visibility": "private", "fork": False}
        event_file.write_text(json.dumps(event or {"repository": repo}), encoding="utf-8")
        with patch.dict(os.environ, GITHUB_EVENT_PATH=str(event_file), GITHUB_RUN_ID=RUN.split("-")[1],
                        GITHUB_RUN_ATTEMPT="2", GITHUB_SHA=BUILD):
            return evidence.ci(self.source, project=self.folder, output=self.output)

    def xml(self, child=""):
        directory = self.folder / "api-java/target/surefire-reports"
        directory.mkdir(parents=True)
        (directory / "TEST-Suite.xml").write_text(
            f'<testsuite name="{PRIVATE}"><testcase name="{PRIVATE}">{child}</testcase></testsuite>',
            encoding="utf-8")

    def test_private_export_roundtrip_drops_runner_text(self):
        self.xml("<skipped/>")
        shared = {"testResults": [{"name": PRIVATE, "assertionResults": [
            {"title": CASE + " " + PRIVATE, "status": "passed", "meta": {"token": PRIVATE}}]}]}
        (self.output / "shared.json").write_text(json.dumps(shared), encoding="utf-8")
        self.assertEqual(self.export(), dict(total=2, unmapped=1, skipped=1, failed=0, blocked=0))
        artifact = self.path.read_text(encoding="utf-8")
        self.assertNotIn(PRIVATE, artifact)
        self.assertNotIn("name", artifact)
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(evidence.receive(self.root, self.path), json.loads(artifact)["stats"])
        self.assertEqual([r["Case"] for r in runs.history(self.root, RUN)], [CASE])

    def test_private_same_repository_only(self):
        repo = {"private": True, "full_name": evidence.gh.REPO, "visibility": "private", "fork": False}
        for event in ({"repository": dict(repo, private=False)}, {"repository": dict(repo, fork=True)},
                      {"repository": dict(repo, visibility="public")}, {"repository": dict(repo, full_name="x/y")},
                      {"repository": repo, "pull_request": {"head": {"repo": {"full_name": "x/y"}}}},
                      {"repository": repo, "pull_request": {"head": {"repo": None}}}):
            with self.subTest(event=event), self.assertRaisesRegex(ValueError, "private CI"):
                self.export(event)
            self.assertFalse(self.source.exists())

    def test_missing_runner_keeps_only_partial_evidence_and_fails(self):
        self.xml("<failure/>")
        with self.assertRaisesRegex(ValueError, "Missing"):
            self.export()
        self.assertEqual(evidence.receive(self.root, self.path)["failed"], 1)
        self.assertEqual(runs.history(self.root, RUN), [])

    def test_client_pr_reports_only_observed_journeys_and_main_requires_api(self):
        repo = dict(private=True, full_name=evidence.gh.REPO, visibility="private", fork=False)
        event = {"repository": repo, "pull_request": {"head": {"repo": repo}}}
        shared = {"testResults": [{"name": PRIVATE, "assertionResults": [
            {"title": CASE + " " + PRIVATE, "status": "passed"}]}]}
        (self.output / "shared.json").write_text(json.dumps(shared), encoding="utf-8")
        for name, scope in [("push", "false"), ("workflow_dispatch", "false"), ("pull_request", "")]:
            with patch.dict(os.environ, GITHUB_EVENT_NAME=name, QA_INCLUDE_API=scope):
                with self.assertRaisesRegex(ValueError, "API evidence"):
                    self.export(event)
        with patch.dict(os.environ, GITHUB_EVENT_NAME="pull_request", QA_INCLUDE_API="false"):
            with self.assertRaisesRegex(ValueError, "API evidence"):
                self.export()
            self.assertEqual(self.export(event)["total"], 1)
        self.assertNotIn(PRIVATE, self.path.read_text())

    def test_hash_once_retain_source_time_and_no_duplicate_history(self):
        with patch.object(evidence, "digest", wraps=evidence.digest) as hashed:
            self.assertEqual(self.receive(self.data), self.data["stats"])
            hashed.assert_called_once()
        self.assertEqual(self.receive(self.data), self.data["stats"])
        self.assertEqual(runs.load(self.root, RUN)["created"], UTC)
        rows = runs.history(self.root, RUN)
        self.assertEqual([r["Result"] for r in rows], ["Fail", "Pass"])
        self.assertEqual([r["UTC"] for r in rows], [UTC, UTC])
        self.assertTrue(all(r["Case"] == CASE and r["Tester"] == "automation" for r in rows))
        self.assertNotEqual(rows[0]["Evidence"], rows[1]["Evidence"])

    def test_reject_wrong_totals_empty_or_unexpected_data_before_writing(self):
        stats = self.data["stats"]
        invalid = [dict(self.data, stats=dict(stats, **{k: n + 1})) for k, n in stats.items()]
        invalid.extend([{}, [], None, dict(self.data, utc="2026-02-30T12:30:45Z"),
                        dict(self.data, run="ci-88-0"), dict(self.data, build="b"*39),
                        dict(self.data, catalogue="d"*64), dict(self.data, stats=dict(stats, skipped=True)),
                        dict(self.data, stats={}, observations=[]), dict(self.data, log=PRIVATE)])
        for i, body in enumerate(invalid):
            with self.subTest(index=i), self.assertRaises(ValueError) as raised:
                self.receive(body)
            self.assertNotIn(PRIVATE, str(raised.exception))
            self.assertFalse(self.root.exists())

    def test_identity_and_retry_validation(self):
        for index, replacement in [
            (1, dict(fingerprint="b"*64)), (1, dict(case=SECOND)), (1, dict(case=None)),
            (1, dict(attempt=1)), (1, dict(attempt=3)), (0, dict(attempt=True)),
            (0, dict(case="TC-XYZ-000-N")), (0, dict(result="Unknown")), (2, dict(fingerprint=PRIVATE)),
            (2, dict(output=PRIVATE)), (3, dict(case=[])), (3, dict(fingerprint=None)),
        ]:
            body = deepcopy(self.data)
            body["observations"][index].update(replacement)
            with self.subTest(index=index, replacement=replacement), self.assertRaises(ValueError) as raised:
                self.receive(body)
            self.assertNotIn(PRIVATE, str(raised.exception))
            self.assertFalse(self.root.exists())

    def test_malformed_or_oversized_input(self):
        for raw in (b'{"run":1,"run":2}', b"{", b"\xff"):
            self.path.write_bytes(raw)
            with self.assertRaisesRegex(ValueError, "Malformed"):
                evidence.receive(self.root, self.path)
        with patch.object(evidence.qa_results, "MAX_BYTES", 8), self.assertRaisesRegex(ValueError, "Oversized"):
            self.receive(self.data)
        self.assertFalse(self.root.exists())

    def test_resume_after_history_commit_and_refuse_replacement(self):
        with patch.object(evidence, "write", side_effect=OSError("interrupted")), self.assertRaises(OSError):
            self.receive(self.data)
        self.assertEqual(len(runs.history(self.root, RUN)), 2)
        self.assertEqual(self.receive(self.data), self.data["stats"])
        for change in (dict(build="2"*40), dict(utc="2025-05-01T12:30:46Z")):
            with self.assertRaisesRegex(ValueError, "Conflicting"):
                self.receive(dict(self.data, **change))
        self.assertEqual(len(runs.history(self.root, RUN)), 2)
        manifest = next((self.root / RUN / "automation").glob("*.json"))
        manifest.write_text("[]", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Damaged"):
            self.receive(self.data)

    def test_reject_collision_with_manual_run(self):
        runs.start(self.root, RUN, BUILD, "other", "Android", "manual", created=UTC)
        with self.assertRaisesRegex(ValueError, "Conflicting"):
            self.receive(self.data)
        self.assertEqual(runs.history(self.root, RUN), [])


if __name__ == "__main__":
    unittest.main()
