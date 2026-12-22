"""TC-IND-006-B. Local rotation exercise. IN tags cannot prove physical residency."""
import sqlite3
import unittest


DAY = 86_400
NOW = 1_812_345_678  # UTC seconds, deliberately away from a day boundary.
# Exercise choices only. Neither the longer class nor the tolerance sets live policy.
WINDOWS = {"routine": 180 * DAY, "extended": 365 * DAY}
TOLERANCE = 2


class LogExercise:
    def __init__(self):
        self.db = sqlite3.connect(":memory:")
        self.db.execute("""
            CREATE TABLE logs (
                ref INTEGER PRIMARY KEY, observed INTEGER NOT NULL, event TEXT NOT NULL,
                keep_until INTEGER NOT NULL, held INTEGER NOT NULL DEFAULT 0
            )
        """)
        self.locations = {"primary": "IN", "replica": "IN"}
        self.readers = {"mock-responder"}
        self.alerts = []

    def check_location(self):
        if self.locations != {"primary": "IN", "replica": "IN"}:
            raise PermissionError("Unverified storage location")

    def append(self, record):
        self.check_location()
        if (set(record) != {"observed", "event", "class"}
                or type(record["observed"]) is not int
                or record["event"] not in ("login-denied", "access-revoked")
                or type(record["class"]) is not str or record["class"] not in WINDOWS):
            raise ValueError("Unexpected log fields or values")
        expiry = record["observed"] + WINDOWS[record["class"]]
        with self.db:
            return self.db.execute(
                "INSERT INTO logs (observed, event, keep_until) VALUES (?, ?, ?)",
                (record["observed"], record["event"], expiry),
            ).lastrowid

    def rotate(self, local, reference):
        self.check_location()
        if (type(local) is not int or type(reference) is not int
                or abs(local - reference) > TOLERANCE
                or self.db.execute("SELECT 1 FROM logs WHERE observed > ? LIMIT 1", (reference,)).fetchone()):
            self.alerts.append("clock-unverified")
            raise ValueError("Rotation paused")
        # Even a tolerated fast clock must not shorten retention.
        with self.db:
            self.db.execute("DELETE FROM logs WHERE held=0 AND keep_until < ?", (reference,))

    def sample(self, actor):
        self.check_location()
        if actor not in self.readers:
            raise PermissionError("No active grant")
        # Exercise evidence contains opaque references and times only.
        return self.db.execute("SELECT ref, observed FROM logs ORDER BY ref LIMIT 8").fetchall()


class IctLogTest(unittest.TestCase):
    def setUp(self):
        self.store = LogExercise()
        self.addCleanup(self.store.db.close)
        self.reader = "mock-responder"
        self.record = {"observed": NOW - 181 * DAY, "event": "login-denied", "class": "routine"}

    def test_exact_rolling_boundary_with_fast_clock_and_repeat_rotation(self):  # TC-IND-006-B
        ages = (179 * DAY, 180 * DAY - 1, 180 * DAY, 180 * DAY + 1, 181 * DAY)
        rows = [(self.store.append({**self.record, "observed": NOW - age}), NOW - age) for age in ages]
        self.assertEqual(self.store.sample(self.reader), rows)
        for offset in (TOLERANCE, -TOLERANCE):
            self.store.rotate(NOW + offset, NOW)
            self.assertEqual(self.store.sample(self.reader), rows[:3])
        self.assertFalse(self.store.alerts)
        self.store.rotate(NOW + 1, NOW + 1)
        self.assertEqual(self.store.sample(self.reader), rows[:2])

    def test_longer_schedule_and_scoped_hold_survive_routine_rotation(self):  # TC-IND-006-B
        self.store.append(self.record)
        extended = self.store.append({**self.record, "class": "extended"})
        held = self.store.append(self.record)
        self.store.db.execute("UPDATE logs SET held=1 WHERE ref=?", (held,))
        at = self.record["observed"]
        self.store.rotate(NOW, NOW)
        self.assertEqual(self.store.sample(self.reader), [(extended, at), (held, at)])
        expiry = at + 365 * DAY
        self.store.rotate(expiry, expiry)
        self.assertEqual(self.store.sample(self.reader), [(extended, at), (held, at)])
        self.store.rotate(expiry + 1, expiry + 1)
        self.assertEqual(self.store.sample(self.reader), [(held, at)])
        self.store.db.execute("UPDATE logs SET held=0 WHERE ref=?", (held,))
        self.store.rotate(expiry + 2, expiry + 2)
        self.assertEqual(self.store.sample(self.reader), [])

    def test_missing_or_drifting_clock_alerts_and_preserves_expired_sample(self):  # TC-IND-006-B
        ref = self.store.append(self.record)
        for local, reference in ((NOW + 3, NOW), (NOW - 3, NOW), (NOW, None), (None, NOW)):
            with self.subTest(local=local, reference=reference):
                self.store.alerts.clear()
                with self.assertRaisesRegex(ValueError, "paused"):
                    self.store.rotate(local, reference)
                self.assertEqual(self.store.alerts, ["clock-unverified"])
                self.assertEqual(self.store.sample(self.reader), [(ref, self.record["observed"])])

        future = self.store.append({**self.record, "observed": NOW + 1})
        self.store.alerts.clear()
        with self.assertRaisesRegex(ValueError, "paused"):
            self.store.rotate(NOW, NOW)
        self.assertEqual(self.store.alerts, ["clock-unverified"])
        self.assertEqual(self.store.sample(self.reader), [(ref, self.record["observed"]), (future, NOW + 1)])

    def test_unapproved_or_missing_location_stops_writes_reads_and_rotation(self):  # TC-IND-006-B
        ref = self.store.append(self.record)
        for locations in ({"primary": "IN"}, {"primary": "IN", "replica": "outside"},
                          {"primary": "", "replica": "IN"}):
            self.store.locations = locations
            with self.assertRaises(PermissionError):
                self.store.append(self.record)
            with self.assertRaises(PermissionError):
                self.store.sample(self.reader)
            with self.assertRaises(PermissionError):
                self.store.rotate(NOW, NOW)
        self.store.locations = {"primary": "IN", "replica": "IN"}
        self.assertEqual(self.store.sample(self.reader), [(ref, self.record["observed"])])

    def test_minimum_fields_bounded_sample_and_revoked_access(self):  # TC-IND-006-B
        for extra in ({"payload": "mock-note"}, {"member": "mock-id"},
                      {"event": "mock-private-text"}, {"class": "unscheduled"}, {"observed": None}):
            with self.assertRaises(ValueError):
                self.store.append({**self.record, **extra})
        self.assertEqual(self.store.sample(self.reader), [])
        with self.assertRaises(PermissionError):
            self.store.sample("mock-member")
        refs = [self.store.append(self.record) for _ in range(9)]
        self.assertEqual(self.store.sample(self.reader), [(ref, self.record["observed"]) for ref in refs[:8]])
        self.store.readers.clear()
        with self.assertRaises(PermissionError):
            self.store.sample(self.reader)
