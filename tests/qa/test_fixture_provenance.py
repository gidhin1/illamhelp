"""DAT-008. Every approval, input and withdrawal in this suite is synthetic."""
import csv
import hashlib
import json
import subprocess
import sys
import unittest
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import UUID

from scripts import fixture_provenance as fixtures

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests/postgres"))
import seed_search_pilot


class RepositoryFixtureTest(unittest.TestCase):
    # The non-member engineering media listed in tests/playwright/fixtures/SOURCES.md.
    MEDIA = {
        "commons-plumber-under-sink.jpg": "86a1fcd14df610adc8a33ac918ab16923e8e1efe1d3a601610f8e6dbc20f4003",
        "commons-plumbing-valve.jpg": "1b5b3705787be0600ed6eadb6fc7c0a63c70d71f01e38c637e0a6158886fdc2e",
        "sample-video-640x360.mp4": "5e66e01296a4984841baaf0b9542aed07a5d5eb84958135a8d612b9ff1ec9419",
        "service-proof-sink.png": "3c029710296d0af77219f7d16305cad69da81c3a48ea96a79baea285d3a12b8f",
        "service-proof-video.mp4": "3bb938fb70049e3e45f533b37ccae995ae96516e04c2f35b0c1142e47b2a39c1",
        "verification-document.png": "5e3d382db4dd83d59aa5742793ad6b7903409e865c83bcbc54835049f043bc15",
    }

    def test_tracked_fixtures_and_no_report_or_trace_additions(self):
        tracked = subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT).decode().split("\0")
        media = ROOT / "tests/playwright/fixtures"
        sources = (media / "SOURCES.md").read_text()
        seen = set()
        for name in filter(None, tracked):
            file = Path(name)
            self.assertFalse({"reports", "test-results", "playwright-report", "blob-report", "artifacts"}
                             .intersection(file.parts), "Keep runner outputs private")
            self.assertNotIn(file.suffix.lower(), {".har", ".log", ".trace", ".zip"}, "Remove the private trace")
            if not {"tests", "test", "__tests__", "fixtures", "__fixtures__"}.intersection(file.parts):
                continue
            path = ROOT / file
            self.assertFalse(path.is_symlink(), "Unexpected test symlink")
            if path.parent == media and file.name != "SOURCES.md":
                self.assertIn(file.name, self.MEDIA, "Review new fixture provenance first")
                self.assertIn(file.name, sources)
                self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), self.MEDIA[file.name])
                seen.add(file.name)
            elif name == "api-java/src/test/resources/api-documentation-paths.txt":
                # First-party route probes shared by the Spring and packaged API tests.
                paths = path.read_text(encoding="utf-8").splitlines()
                fixtures.check_redacted(paths)
                self.assertEqual(len(paths), 13)
                self.assertEqual(len(set(paths)), len(paths))
                for route in paths:
                    self.assertRegex(route, r"^/[a-z0-9-]+(?:/[a-z0-9-]+)*(?:\.(?:js|html|yaml)|/)?$")
            elif name in {"charts/illamhelp-app/templates/tests/test-connection.yaml",
                          "api-java/src/test/resources/card-growth.sql",
                          "tests/postgres/fixtures/discover-pilot-grades.json",
                          "tests/postgres/fixtures/people-search-response.json", "tests/capacity/seed.sql"}:
                fixtures.check_redacted(path.read_text().splitlines())
            else:
                self.assertIn(file.suffix, {".java", ".sh", ".js", ".mjs", ".py", ".ts", ".tsx", ".md"},
                              "Inspect source and ownership before admitting another test artifact")
        self.assertEqual(seen, set(self.MEDIA))


def source(key="sample", root="a", child="b"):
    return {"id": key, "sha256": root * 64, "origin": "synthetic", "split": "holdout",
            "provenance": "evidence-sandbox", "derivatives": [{"kind": "frame", "sha256": child * 64}]}


def lineage(*sources, purpose="moderation"):
    return {"purpose": purpose, "prepared_by": "mock-lab", "sources": list(sources)}


def register(data, manifest):
    return {"reviews": [{"digest": fixtures.fingerprint(data, manifest), "reviewers": ["mock-a", "mock-b"],
                         "approval": "evidence-sandbox"}], "withdrawn": []}


class LineageTest(unittest.TestCase):
    def setUp(self):
        self.data = [{"id": "sample", "grade": 1}]
        self.manifest = lineage(source())
        self.current = register(self.data, self.manifest)

    def approve(self):
        return fixtures.approve(self.data, "moderation", [row["id"] for row in self.data], self.manifest, self.current)

    def test_approval_binds_purpose_split_origin_and_every_label(self):
        self.assertTrue(self.approve()["synthetic"])
        self.data[0]["grade"] = 2
        with self.assertRaisesRegex(ValueError, "approval"):
            self.approve()
        self.data.append({"id": "unapproved", "grade": 1})
        self.current = register(self.data, self.manifest)
        with self.assertRaisesRegex(ValueError, "approved origin"):
            self.approve()
        self.data.pop()
        for change in ({"origin": "production"}, {"split": "calibration"}, {"provenance": ""},
                       {"sha256": "b" * 64}, {"photo": "private"}):
            self.manifest = lineage({**source(), **change})
            self.current = register(self.data, self.manifest)
            with self.subTest(change=list(change)), self.assertRaises(ValueError):
                self.approve()
        self.manifest = lineage(source(), purpose="job-search")
        self.current = register(self.data, self.manifest)
        with self.assertRaisesRegex(ValueError, "purpose"):
            self.approve()

    def test_self_approval_duplicate_or_missing_reviews_rejected(self):
        for reviewers in ([], ["mock-a"], ["mock-a", "mock-a"], ["mock-b", "mock-lab"]):
            self.current["reviews"][0]["reviewers"] = reviewers
            with self.assertRaisesRegex(ValueError, "independent"):
                self.approve()
        self.current = register(self.data, self.manifest)
        self.current["reviews"] *= 2
        with self.assertRaisesRegex(ValueError, "Conflicting"):
            self.approve()

    def test_deidentified_records_require_collection_controls_even_after_review(self):
        self.manifest["sources"][0]["origin"] = "deidentified"
        self.current = register(self.data, self.manifest)
        with patch.object(fixtures.privacy_register, "blockers", return_value=["pending"]):
            with self.assertRaisesRegex(ValueError, "pending"):
                self.approve()
        with patch.object(fixtures.privacy_register, "blockers", return_value=[]):
            self.assertFalse(self.approve()["synthetic"])

    def test_restore_denies_original_and_reused_frame_and_label_even_after_renaming(self):  # TC-DAT-008-A
        restored = deepcopy(self.manifest)
        reused = lineage(source("renamed", "b", "c"))
        reused["sources"][0]["derivatives"][0]["kind"] = "label"
        unrelated = lineage(source("control", "d", "e"))
        copies = [reused, unrelated, self.manifest]
        affected = fixtures.withdrawal_scope(["a" * 64], copies)
        self.assertEqual(affected, [c * 64 for c in "abc"])
        self.assertEqual(affected, fixtures.withdrawal_scope(["c" * 64], copies))
        with self.assertRaisesRegex(ValueError, "Unknown"):
            fixtures.withdrawal_scope(["f" * 64], copies)
        self.manifest = restored
        self.current["withdrawn"] = affected
        with self.assertRaisesRegex(ValueError, "Withdrawn"):
            self.approve()
        self.data = [{"id": "renamed", "grade": 2}]
        self.manifest = reused
        self.current = dict(register(self.data, reused), withdrawn=affected)
        with self.assertRaisesRegex(ValueError, "Withdrawn"):
            self.approve()


class EvaluatorTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)

    def write(self, name, value):
        path = self.folder / name
        path.write_text(json.dumps(value))
        return path

    def command(self, script, *args, code=2):
        result = subprocess.run([sys.executable, "-B", ROOT / script, *args], capture_output=True, text=True)
        self.assertEqual(result.returncode, code, result.stderr)
        return result

    def test_private_withdrawal_and_restored_holdout_rechecked_at_cli(self):
        data = {"split": "holdout", "policy_version": "mock", "detector_revision": "mock",
                "targets": [{"kind": "video", "decision": "approve"}],
                "observations": [{"kind": "video", "decision": "review", "serious_violation": False,
                                  "reviewer_violations": [], "id": "sample"}]}
        manifest = lineage(source())
        current = register(data, manifest)
        file = self.write("input", data)
        sidecar = self.write("lineage", manifest)
        command = ["tests/media/qualify_moderation.py", file, "--manifest", sidecar]
        self.command(*command)
        digest = self.command(*command, "--digest", code=0).stdout.strip()
        self.assertEqual(digest, current["reviews"][0]["digest"])
        review = self.write("live", current)
        self.command(*command, "--register", review, code=1)
        scope = self.folder / "affected"
        self.command("scripts/fixture_provenance.py", "--withdraw", self.write("request", ["a" * 64]),
                     sidecar, "--output", scope, code=0)
        self.assertEqual(scope.stat().st_mode & 0o777, 0o600)
        current["withdrawn"] = fixtures.read(scope)
        self.write("live", current)
        self.command(*command, "--register", review)
        file.write_text('{"x":"mock@example.invalid","x":true}')
        result = self.command(*command, "--register", review)
        self.assertNotIn("mock@", result.stderr + result.stdout)

    def test_modified_job_pilot_requires_review_before_api_or_credential_access(self):
        identifiers = iter(range(1, 49))
        cases = seed_search_pilot.pilot_cases(lambda _: str(UUID(int=next(identifiers))))
        self.assertTrue(seed_search_pilot.is_pilot(cases))
        cases[0]["query"]["q"] = "unapproved"
        self.assertFalse(seed_search_pilot.is_pilot(cases))
        result = self.command("tests/postgres/compare_job_search.py", "invalid", "invalid",
                              self.write("cases", cases), "--opensearch-stats-url", "invalid")
        self.assertIn("--manifest", result.stderr)

    def test_discover_external_review_binds_frozen_labels_and_run(self):
        job = {"title": "Tap repair", "trade": "Plumbing", "area": "Pune", "ageHours": 4, "newPoster": True}
        run = {"cases": [{"case": "mock", "filters": "area=Pune", "query": "tap", "language": "en",
                          "area": "Pune", "supply": "local",
                          "orders": {k: ["near"] for k in ("newest", "recommended", "text")}}],
               "jobs": {"near": job}}
        pool = {"cases": {"mock": "local"}, "pools": {"local": {"near": 1}}}
        command = ["tests/postgres/evaluate_discover_ranking.py", "--run", self.write("run", run),
                   "--pool", self.write("pool", pool)]
        blind = self.folder / "sheet"
        self.command(*command, "--blind", blind)
        self.assertFalse(blind.exists())
        manifest = lineage(source("mock"), purpose="discover")
        data = {"run": run, "pool": pool, "review": None}
        command += ["--manifest", self.write("manifest", manifest)]
        current = self.write("register", register(data, manifest))
        self.command(*command, "--blind", blind, "--register", current, code=0)
        with blind.open() as file:
            rows = list(csv.DictReader(file))
        rows[0]["grade"] = "2"
        with blind.open("w") as file:
            writer = csv.DictWriter(file, fieldnames=list(rows[0]))
            writer.writeheader()
            writer.writerows(rows)
        self.command(*command, "--review", blind, "--register", current)
        self.write("register", register(dict(data, review=rows), manifest))
        result = self.command(*command, "--review", blind, "--register", current, code=0)
        self.assertIn("case=mock,recommended,1,1.0000", result.stdout)
        self.assertNotIn("Tap repair", result.stdout)
