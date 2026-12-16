"""DAT-001 evidence integrity and IND-002 first-collection review."""
import csv
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
import shutil
import unittest
from unittest.mock import patch

from scripts import privacy_register as register


class RegisterTest(unittest.TestCase):
    def setUp(self):
        self.data = register.load(register.ROOT / "docs/privacy")
        self.day = date(2026, 12, 16)
        self.now = datetime(2026, 12, 16, 12, tzinfo=timezone.utc)
        clock = patch.object(register, "datetime")
        self.addCleanup(clock.stop)
        clock.start().now.side_effect = lambda zone: self.now.astimezone(zone)

    def test_inventory_and_pending_decisions(self):
        register.validate(self.data)
        blocks = set(register.blockers(self.data, self.day))
        self.assertLessEqual({"control/authority", "control/rights-drill", "control/breach-owner",
                              "retention/verification", "processor/hosting"}, blocks)
        self.assertNotIn("retention/operational", blocks)

    def test_day_before_and_on_commencement_in_india(self):
        current = {"transition", "incident"}
        for day, additional in [
            (date(2025, 11, 13), {"publication"}),
            (date(2026, 11, 13), {"manager"}),
            (date(2027, 5, 13), {"scope", "security", "retention", "eligibility", "rights", "transfer", "enforcement"}),
        ]:
            self.assertEqual(register.applicable(self.data, day - timedelta(days=1)), current)
            current.update(additional)
            self.assertEqual(register.applicable(self.data, day), current)
        self.assertIn("commencement-recheck/rights", set(register.blockers(self.data, day)))

    def test_future_review_cannot_clear_an_earlier_collection_date(self):
        self.data["obligations"]["manager"]["reviewed"] = "2026-12-17"
        self.assertIn("commencement-recheck/manager", set(register.blockers(self.data, self.day)))

    def test_review_becomes_current_at_midnight_in_india(self):
        self.now = datetime(2026, 12, 15, 18, 29, 59, tzinfo=timezone.utc)
        issue = "commencement-recheck/manager"
        self.assertIn(issue, set(register.blockers(self.data, self.day)))
        self.now += timedelta(seconds=1)
        self.assertNotIn(issue, set(register.blockers(self.data, self.day)))

    def test_an_individual_omission_cannot_hide_behind_other_blockers(self):
        for row in self.data["classes"].values():
            if row["minimum"] == "pending":
                row.update(minimum="0", maximum="14")
        for row in self.data["processors"].values():
            if row["status"] == "unverified":
                row["status"] = "verified"
        for row in self.data["controls"].values():
            row["reference"] = "evidence-synthetic"
        register.validate(self.data)
        self.assertEqual(list(register.blockers(self.data, self.day)), [])
        for name, key, field, state, issue in [
            ("processors", "smtp", "status", "unverified", "processor/smtp"),
            ("classes", "job", "maximum", "pending", "retention/job"),
            *(("controls", control, "reference", "pending", "control/" + control) for control in register.CONTROLS),
        ]:
            with self.subTest(key=key):
                row = self.data[name][key]
                before = row[field]
                row[field] = state
                self.assertEqual(list(register.blockers(self.data, self.day)), [issue])
                row[field] = before

    def test_removed_records(self):
        for name, key in [
            ("fields", ("sql", "users", "id")), ("classes", "account"),
            ("processors", "apple-login"), ("copies", "apple-broker"),
            ("controls", "rights-channel"), ("obligations", "retention"),
        ]:
            with self.subTest(name=name):
                row = self.data[name].pop(key)
                with self.assertRaisesRegex(ValueError, "missing"):
                    register.validate(self.data)
                self.data[name][key] = row

    def test_missing_owner_and_duplicate_mapping(self):
        with TemporaryDirectory() as temp:
            path = Path(temp)
            for f in (register.ROOT / "docs/privacy").glob("*.csv"):
                shutil.copyfile(f, path / f.name)
            dest = path / "classes.csv"
            with dest.open(encoding="utf-8", newline="") as stream:
                header, *rows = csv.reader(stream)
            for change in ("missing owner", "duplicate"):
                with dest.open("w", encoding="utf-8", newline="") as stream:
                    writer = csv.writer(stream)
                    writer.writerows([header, *rows])
                    extra = rows[0][:]
                    if change == "missing owner":
                        extra[header.index("owner")] = ""
                    writer.writerow(extra)
                with self.assertRaisesRegex(ValueError, "Missing" if change == "missing owner" else "Duplicate"):
                    register.load(path)

    def test_unknown_basis_reversed_bounds_and_missing_evidence(self):
        for table, key, edits in [
            ("classes", "contact", {"authority": "automatic"}),
            ("classes", "job", {"minimum": "12", "maximum": "3"}),
            ("classes", "credential", {"minimum": "n/a", "maximum": "n/a"}),
            ("processors", "scanner", {"classes": "imaginary"}),
            ("processors", "postgres", {"status": "disabled"}),
            ("processors", "storage", {"source": "../missing"}),
            ("obligations", "incident", {"starts": "2026-02-30"}),
            ("controls", "exit", {"reference": "done"}),
            ("copies", next(iter(self.data["copies"])), {"processor": "unregistered"}),
        ]:
            with self.subTest(key=key):
                old = self.data[table][key].copy()
                self.data[table][key].update(edits)
                with self.assertRaises(ValueError):
                    register.validate(self.data)
                self.data[table][key] = old
