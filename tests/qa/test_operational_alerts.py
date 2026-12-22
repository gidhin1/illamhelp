"""TC-OPS-008-B. Local receiver and deterministic timing, with no live destination."""
import csv
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "overload"))
from alerts import BACKUP, PRIMARY, Receiver, rehearse
from incident_drill import check, examples, read, write_example
import reporting_drill
sys.path.pop(0)


class AlertTest(unittest.TestCase):
    def test_delivery_ack_and_recovery(self):
        events = rehearse()
        self.assertEqual([(r["incident"], r["at"], r["action"], r["recipient"]) for r in events], [
            (1, 300, "opened", PRIMARY),
            (1, 420, "escalated", BACKUP),
            (1, 420, "acknowledged", BACKUP),
            (1, 480, "recovered", PRIMARY),
            (1, 480, "recovered", BACKUP),
            (2, 501, "opened", PRIMARY),
            (2, 510, "acknowledged", PRIMARY),
            (2, 520, "recovered", PRIMARY),
        ])
        self.assertEqual([r["signal"] for r in events], ["rejected/APPLY/http"] * 5 + ["zero-ready"] * 3)

    def test_one_lane_must_increase_for_five_full_intervals(self):
        r = Receiver()
        for t in range(0, 300, 60):
            r.rejections(t, "GENERAL", "http", {"one": 10, "two": t})
            r.rejections(t, "GENERAL", "grpc", {"one": 50, "two": 0})
            r.rejections(t, "APPLY", "http", {"one": t, "two": 3})
        self.assertFalse(r.receipts)
        r.rejections(300, "GENERAL", "http", {"one": 10, "two": 240})
        r.rejections(300, "GENERAL", "grpc", {"one": 51, "two": 0})
        r.rejections(300, "APPLY", "http", {"one": 241, "two": 3})
        self.assertEqual([s.signal for s in r.receipts], ["rejected/APPLY/http"])
        r.rejections(300, "APPLY", "http", {"one": 241, "two": 3})
        r.readiness(300, [503, 503])
        self.assertEqual(len(r.active), 2)
        r.readiness(301, [503, 200])
        self.assertEqual(list(r.active), ["rejected/APPLY/http"])

    def test_partial_samples_and_resets_cannot_start_or_recover_an_incident(self):
        for bad in ({}, {"a": 0}, {"a": 0, "b": 200}, {"a": 5, "c": 12},
                    {"a": None, "b": 11}, {"a": -1, "b": 11}):
            with self.subTest(bad=bad):
                r = Receiver()
                for minute in range(5):
                    r.rejections(60 * minute, "LOGOUT", "http", {"a": minute, "b": 10})
                r.rejections(300, "LOGOUT", "http", bad)
                self.assertFalse(r.receipts)
                for minute in range(6, 12):
                    r.rejections(60 * minute, "LOGOUT", "http", {"a": minute, "b": 10})
                self.assertEqual([s.at for s in r.receipts], [660])
                r.rejections(720, "LOGOUT", "http", bad)
                self.assertEqual(len(r.active), 1)
                r.advance(820)
                self.assertEqual(r.receipts[-1].action, "escalated")
                r.rejections(840, "LOGOUT", "http", {"a": 20, "b": 10})
                self.assertTrue(r.active)
                r.rejections(900, "LOGOUT", "http", {"a": 20, "b": 10})
                self.assertFalse(r.active)

    def test_actuator_double_counts_and_invalid_samples(self):
        r = Receiver(1)
        for minute in range(6):
            r.rejections(60 * minute, "BOOKING", "http", {"one": float(minute)})
        self.assertEqual([event.at for event in r.receipts], [300])
        for minute, bad in enumerate((False, 1.5, -1.0, float("nan"), float("inf")), 6):
            r.rejections(60 * minute, "BOOKING", "http", {"one": bad})
            self.assertTrue(r.active)
        self.assertEqual([event.action for event in r.receipts], ["opened", "escalated"])

    def test_absent_probe_is_unknown_and_old_receipt_cannot_ack_a_new_alarm(self):
        r = Receiver()
        r.readiness(0, [503])
        r.readiness(1, [None, 503])
        self.assertFalse(r.active)
        r.readiness(2, [503, 503])
        r.readiness(3, [200, None])
        r.readiness(4, [])
        r.readiness(5, [401, 403])
        self.assertFalse(r.acknowledge(6, 1, BACKUP))
        self.assertFalse(r.acknowledge(7, 1, "unassigned"))
        self.assertTrue(r.acknowledge(8, 1, PRIMARY))
        self.assertFalse(r.acknowledge(9, 1, PRIMARY))
        r.readiness(200, [200, 200])
        r.readiness(201, [503, 503])
        self.assertFalse(r.acknowledge(202, 1, PRIMARY))
        r.advance(321)
        r.advance(330)
        self.assertEqual([s.action for s in r.receipts],
                         ["opened", "acknowledged", "recovered", "opened", "escalated"])

    def test_labels_are_bounded_and_no_replica_names_reach_receipts(self):
        r = Receiver(1)
        for minute in range(6):
            r.rejections(minute * 60, "MODERATION", "grpc", {"private-process-name": minute})
        self.assertNotIn("private-process-name", json.dumps([vars(s) for s in r.receipts]))
        for lane, transport in [("MODERATION", "http"), ("APPLY", "grpc"), ("private", "http")]:
            with self.assertRaises(ValueError):
                r.rejections(360, lane, transport, {"private-process-name": 1})
        for t in (200, float("nan"), float("inf")):
            with self.assertRaises(ValueError):
                r.advance(t)


class IncidentTest(unittest.TestCase):
    """TC-OPS-013-A. These checks never grant real sign-off."""

    def test_five_injects_cover_every_band(self):  # TC-OPS-013-A
        log = examples()
        check(log, reporting_drill.example())
        self.assertEqual({row["severity"] for row in log}, {"SEV-1", "SEV-2", "SEV-3", "SEV-4"})
        for entries in (log[:-1], log + log[:1], [log[1]] + log[1:]):
            with self.assertRaises(ValueError):
                check(entries, reporting_drill.example())

    def test_exposure_requires_matching_reporting_exercise(self):  # TC-OPS-013-A
        log = examples()
        reporting = reporting_drill.example()
        for changes in [
            {"closed": "22"}, {"contained": "7"},
            {"business_owner": "independent-reviewer"},
            {"custodian": "person@example.invalid"}, {"action": "private details"},
            {"recovery_receipt": "mock-private note"}, {"evidence": "mock-" + "x" * 65},
            {"privacy_clearance": log[1]["evidence"]},
            {"privacy_clearance": "mock-other-privacy-clearance"},
            {"evidence": log[1]["evidence"]},
            {"recovery_receipt": reporting["cert-in"].ref},
            {"recovery_receipt": reporting["privacy-clearance"].ref.upper()},
        ]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                check([{**log[0], **changes}] + log[1:], reporting)
        for missing in ("member-B", "cert-in", "privacy-clearance", "closed"):
            with self.subTest(missing=missing), self.assertRaises(ValueError):
                check(log, {k: v for k, v in reporting.items() if k != missing})

    def test_example_roundtrip_never_overwrites_and_rejects_unknown_columns(self):
        with TemporaryDirectory() as folder:
            path = Path(folder, "drill.csv")
            write_example(path)
            with self.assertRaises(FileExistsError):
                write_example(path)
            self.assertEqual(read(path), examples())
            prefix, last = path.read_text(encoding="utf-8").rstrip().rsplit(",", 1)
            path.write_text(prefix + ',"' + last, encoding="utf-8")
            with self.assertRaises(csv.Error):
                read(path)
            path.write_text("wrong,columns\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                read(path)

    def test_incomplete_drills_do_not_pass(self):  # TC-OPS-013-A
        log = examples()
        exposure = log[0]
        for changes in [
            {"severity": "SEV-3"}, {"deputy": exposure["commander"]},
            {"backup": exposure["primary"]}, {"ack_by": "unknown"},
            {"escalated": "1"}, {"escalated": "3"}, {"ack_at": "5"}, {"ack_at": "1"},
            {"updates": "5"}, {"updates": "9 20"}, {"updates": "5 15 12 22"},
            {"stakeholders": "unknown"}, {"updates": "5 15 25 32"},
            {"contained": "28"}, {"verified": "31"}, {"privacy_clearance": ""},
            {"privacy_clearance": "denied"}, {"privacy_decision": "pending"},
            {"privacy_clearance": exposure["evidence"]},
            {"privacy_clearance": exposure["recovery_receipt"]},
            {"business_owner": exposure["commander"].upper()}, {"deputy": exposure["commander"].upper()},
            {"custodian": ""}, {"recovery_receipt": exposure["evidence"]},
            {"decision": "pending"}, {"business_owner": exposure["commander"]},
            {"action": ""}, {"action_owner": ""}, {"due": "21"}, {"closed": "-1"},
        ]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                check([{**exposure, **changes}] + log[1:], reporting_drill.example())
