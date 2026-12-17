"""Private QA cycle contracts. Only synthetic evidence in a temporary directory."""
import csv
import io
import json
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from scripts import qa_catalogue as qa
from scripts import qa_runs as runs


CASE = "TC-DSC-002-A"
OBSERVED = dict(case_id=CASE, result="Pass", actual="Boundary included", evidence="proof-01", tester="qa")


class CycleTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cases = qa.read_rows((qa.QA / "cases").glob("*.md"), cases=True)

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / "private"
        self.run = "pilot-01"
        self.sheet = self.start(self.run)

    def start(self, name):
        return runs.start(self.root, name, "build-52", "fixture", "Android", "light")

    def load(self):
        return runs.load(self.root, self.run)["rows"]

    def history(self):
        return runs.history(self.root, self.run)

    def observe(self, **changes):
        return runs.record(self.root, self.run, **{**OBSERVED, **changes})

    def manual(self, rows):
        path = self.root / "manual.csv"
        with path.open("w", encoding="utf-8-sig", newline="") as out:
            writer = csv.DictWriter(out, fieldnames=next(qa.run_sheet({})))
            writer.writeheader()
            writer.writerows(rows)
        return path

    def test_unredacted_attempts_never_enter_history_including_manual_and_retry_batches(self):
        original = self.sheet.read_bytes()
        with self.assertRaisesRegex(ValueError, "sensitive"):
            runs.start(self.root, "leak", "build", "qa@example.invalid", "Web", "dark")
        self.assertFalse((self.root / "leak").exists())
        for leak in ("mock%40example.invalid", "०००० ०००० ००००", "Authorization: Bearer demo",
                     "https://example.invalid/test?X-Amz-Signature=demo", "ABCDE0000Z"):
            with self.assertRaisesRegex(ValueError, "sensitive"):
                runs.record_many(self.root, self.run, [{**OBSERVED, "actual": leak}, OBSERVED])
        rows = self.load()
        rows[0].update(Result="Pass", UTC="2026-12-15T10:30:00Z", Tester="manual",
                       Evidence="cookie=mock", Actual="Expected result")
        with self.assertRaisesRegex(ValueError, "sensitive"):
            runs.import_sheet(self.root, self.run, self.manual(rows))
        self.assertEqual(self.history(), [])
        self.assertEqual(self.sheet.read_bytes(), original)

    def test_private_complete_sheet_and_metadata(self):
        rows = self.load()
        self.assertEqual([row["Case"] for row in rows], sorted(self.cases))
        self.assertEqual({r["Result"] for r in rows}, {"Not run"})
        self.assertEqual([r["id"] for r in runs.list_runs(self.root)], [self.run])
        self.assertEqual(self.history(), [])
        with redirect_stdout(io.StringIO()):
            qa.report(self.sheet, self.cases)
        for folder in self.root, self.sheet.parent, self.sheet.parent / "history":
            self.assertEqual(folder.stat().st_mode & 0o777, 0o700)
        self.assertEqual(self.sheet.stat().st_mode & 0o777, 0o600)
        with self.assertRaises(ValueError):
            self.start(self.run)

    def test_run_names_and_linked_directories_cannot_escape_root(self):
        for name in ("", "..", "./pilot", "a/b", "/outside", "a\\b", "bad\nname"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.start(name)
        (self.root / "link").symlink_to(self.sheet.parent, target_is_directory=True)
        with self.assertRaises(ValueError):
            runs.load(self.root, "link")
        self.sheet.unlink()
        self.sheet.symlink_to(self.sheet.parent / "initial.csv")
        with self.assertRaises(ValueError):
            self.observe()

    def test_retries_keep_history_and_do_not_replace_other_variants(self):
        failed = self.observe(result="Fail", issue="bug-1", actual="Boundary omitted")
        first = next((self.sheet.parent / "history").iterdir())
        original = first.read_bytes()
        other = self.observe(variant="dark", result="Blocked", issue="env-1")
        passed = self.observe()
        self.assertEqual(self.history(), [failed, other, passed])
        self.assertEqual(first.read_bytes(), original)
        self.assertEqual([r for r in self.load() if r["Case"] == CASE], [passed, other])
        with redirect_stdout(io.StringIO()):
            qa.report(self.sheet, self.cases)
        selected = runs.regression(self.root, self.run, [])
        self.assertIn("TC-DSC-002-P01", selected)

    def test_invalid_attempts_cannot_change_a_result(self):
        for fields in ({"case_id": "TC-BAD-001-X"}, {"result": "Not run"}, {"result": "Skipped"},
                       {"variant": ""}, {"variant": " light"}, {"actual": "  =1+1"},
                       {"tester": ""}, {"evidence": ""}, {"result": "Blocked"},
                       {"result": "Excluded", "issue": "approval"}):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                self.observe(**fields)
        self.assertEqual(self.history(), [])
        self.observe(result="Excluded", issue="approval", reviewer="independent")
        self.assertEqual(self.history()[0]["Result"], "Excluded")

    def test_atomic_batch_keeps_repeated_attempts_even_after_a_pass(self):
        failure = dict(OBSERVED, result="Fail")
        with self.assertRaises(ValueError):
            runs.record_many(self.root, self.run, [failure, OBSERVED])
        self.assertEqual(self.history(), [])
        batch = [dict(failure, issue="bug-0"), OBSERVED, OBSERVED]
        saved = runs.record_many(self.root, self.run, batch)
        self.assertEqual(self.history(), saved)
        self.assertEqual(len(saved), 3)
        self.assertIn(CASE, runs.regression(self.root, self.run, []))

    def test_manual_import_merges_variants_and_is_idempotent(self):
        rows = self.load()
        row = next(r for r in rows if r["Case"] == CASE)
        row.update(Result="Pass", UTC="2026-12-15T10:30:00Z", Tester="manual",
                   Evidence="restricted", Actual="Pune, पुणे\nObserved")
        rows.append(dict(row, Variant="dark"))
        path = self.manual(rows)
        self.assertEqual(runs.import_sheet(self.root, self.run, path), 2)
        self.assertEqual(runs.import_sheet(self.root, self.run, path), 0)
        self.assertEqual(self.history(), [row, rows[-1]])
        row.update(UTC="2026-12-14T10:30:00Z", Actual="Superseded")
        with self.assertRaisesRegex(ValueError, "Stale"):
            runs.import_sheet(self.root, self.run, self.manual(rows))
        self.assertEqual(len(self.history()), 2)

    def test_reject_changed_scope_design_and_duplicate_manual_variants(self):
        rows = self.load()
        for fields in ({"Build": "build-53"}, {"Environment": "other"}, {"Procedure": "Altered"}):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                runs.import_sheet(self.root, self.run, self.manual([*rows[:-1], dict(rows[-1], **fields)]))
        for bad in (rows[:-1], [*rows, rows[0]]):
            with self.assertRaises(ValueError):
                runs.import_sheet(self.root, self.run, self.manual(bad))
        self.assertEqual(self.history(), [])

    def test_manual_edits_require_explicit_import(self):
        rows = self.load()
        rows[0].update(Result="Pass", UTC="2026-12-15T10:30:00Z", Tester="manual",
                       Evidence="restricted", Actual="Expected result")
        self.sheet.write_bytes(self.manual(rows).read_bytes())
        with self.assertRaisesRegex(ValueError, "import"):
            self.observe()
        self.assertEqual(runs.import_sheet(self.root, self.run, self.sheet), 1)
        self.assertEqual(self.load(), rows)

    def test_history_readable_after_catalogue_change_but_no_new_observations(self):
        observed = self.observe()
        with patch.object(runs, "_catalogue", return_value=(self.cases, "changed")):
            self.assertIn(observed, self.load())
            self.assertEqual(self.history(), [observed])
            self.assertEqual(runs.regression(self.root, self.run, []), sorted(self.cases))
            with self.assertRaisesRegex(ValueError, "Catalogue changed"):
                self.observe()
            with self.assertRaisesRegex(ValueError, "Catalogue changed"):
                runs.import_sheet(self.root, self.run, self.sheet)

    def test_recover_after_commit_before_export(self):
        with patch.object(Path, "replace", side_effect=OSError("interrupted")), self.assertRaises(OSError):
            self.observe()
        self.assertEqual(len(self.history()), 1)
        self.assertIn(self.history()[0], self.load())

    def test_damaged_historical_batch_cannot_be_hidden_by_newer_results(self):
        self.observe(result="Fail", issue="bug-01")
        self.observe()
        first = min((self.sheet.parent / "history").iterdir())
        self.assertEqual(first.stat().st_mode & 0o777, 0o400)
        first.chmod(0o600)
        first.write_text("[]", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "Damaged QA history"):
            self.history()
        with self.assertRaisesRegex(ValueError, "Damaged QA history"):
            self.observe()

    def test_metadata_cannot_relabel_a_build(self):
        meta = self.sheet.parent / "metadata.json"
        changed = dict(json.loads(meta.read_bytes()), build="another-build")
        meta.chmod(0o600)
        meta.write_text(json.dumps(changed), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "metadata"):
            self.observe()
        with self.assertRaisesRegex(ValueError, "metadata"):
            self.load()

    def test_concurrent_writers_cannot_lose_an_attempt(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(self.observe, actual=name) for name in ("first", "second")]
            self.assertCountEqual([f.result() for f in futures], self.history())
        self.assertIn(self.history()[-1], self.load())

    def test_regression_includes_retries_blockers_impacts_and_unknown_code(self):
        self.assertEqual(runs.regression(self.root, self.run, []), [])
        self.observe()
        self.observe()
        self.observe(case_id="TC-DSC-001-A", result="Fail", issue="eligibility")
        self.observe(case_id="TC-APP-003-A", result="Blocked", issue="env")
        selected = runs.regression(self.root, self.run, [])
        self.assertIn(CASE, selected)
        self.assertIn("TC-UAT-005-A", selected)
        self.assertIn("TC-APP-003-A", selected)
        jobs = "api-java/src/main/java/com/illamhelp/api/jobs/JobsController.java"
        impacted = runs.regression(self.root, self.run, [jobs])
        self.assertIn("TC-JOB-001-A", impacted)
        self.assertIn("TC-INT-003-H12", impacted)
        self.assertLess(len(impacted), len(self.cases))
        self.assertEqual(runs.regression(self.root, self.run, [jobs, "new/service.go"]), sorted(self.cases))
