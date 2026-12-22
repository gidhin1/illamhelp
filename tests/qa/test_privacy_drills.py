"""TC-IND-002-B. Local tabletop model only. No real contacts, payloads or approvals."""
import csv
from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "overload"))
from reporting_drill import START, at, example, read, review_breach, write_example
sys.path.pop(0)


@dataclass(frozen=True)
class Receipt:
    ref: str
    time: datetime


def receipts(case, steps):
    return {step: Receipt(f"mock-{case}-{step}", at(minute)) for step, minute in steps.items()}


def check_path(case, log, *steps):
    previous = None
    for step in steps:
        event = log.get(step)
        if not event or event.ref != f"mock-{case}-{step}":
            raise ValueError(f"Missing or mismatched receipt for {step}")
        if event.time.utcoffset() is None or (previous and event.time < previous):
            raise ValueError(f"Invalid clock at {step}")
        previous = event.time


RIGHTS = receipts("rights", {
    "assisted-intake": 0, "acknowledged": 5, "identity-checked": 15,
    "authority-checked": 20, "scope-reviewed": 25, "hold-approved": 29,
    "correction-applied": 30, "recipient-confirmed": 35, "partial-response": 40,
    "appeal-received": 50, "independent-review": 65, "hold-released": 75,
    "copies-reconciled": 80, "response-received": 90, "closed": 95,
})


def review_rights(log, *, verified=True, authorized=True, disclosed=("worker",),
                  held=("disputed-copy",), restored_access=False):
    check_path("rights", log, "assisted-intake", "acknowledged", "identity-checked",
               "authority-checked", "scope-reviewed", "hold-approved", "correction-applied",
               "recipient-confirmed", "partial-response", "appeal-received", "independent-review",
               "hold-released", "copies-reconciled", "response-received", "closed")
    if not verified or not authorized:
        raise ValueError("Unverified identity or authority")
    if disclosed != ("worker",):
        raise ValueError("Disclosure outside approved scope")
    if held != ("disputed-copy",) or restored_access:
        raise ValueError("Hold scope or visibility violation")
    return log["closed"]


INCIDENT = example()


CONTROL_FILE = Path(__file__).resolve().parents[2] / "docs/privacy/controls.csv"
ROUTES = {"rights-channel": "Privacy", "breach-owner": "Security"}


def rehearse_collection(register, rights, breach):
    for route, owner in ROUTES.items():
        if route not in register or register[route]["owner"] != owner:
            raise ValueError("Missing route or owner")
        check_path(route, register[route]["evidence"], "signed-procedure", "probe", "ack")
        if register[route]["evidence"]["ack"].time > START:
            raise ValueError("Reachability not established before rehearsal")
    for control, closure in (("rights-drill", review_rights(rights)),
                             ("breach-drill", review_breach(breach))):
        if register.get(control, {}).get("evidence") != closure:
            raise ValueError("Missing closure evidence")


class PrivacyDrillsTest(unittest.TestCase):
    def setUp(self):
        # Copy only the control IDs and accountable roles. Never edit approval references.
        with CONTROL_FILE.open(encoding="utf-8", newline="") as stream:
            self.register = {row["id"]: {"owner": row["owner"]} for row in csv.DictReader(stream)}
        for route in ROUTES:
            self.register[route]["evidence"] = receipts(route, {"signed-procedure": -60, "probe": -30, "ack": -25})
        self.register["rights-drill"]["evidence"] = RIGHTS["closed"]
        self.register["breach-drill"]["evidence"] = INCIDENT["closed"]

    def test_first_collection_requires_both_routes_and_closure_proof(self):  # TC-IND-002-B
        for missing in (*ROUTES, "rights-drill", "breach-drill"):
            with self.subTest(missing=missing), self.assertRaisesRegex(ValueError, "Missing"):
                rehearsed = {key: value for key, value in self.register.items() if key != missing}
                rehearse_collection(rehearsed, RIGHTS, INCIDENT)
        rehearse_collection(self.register, RIGHTS, INCIDENT)

    def test_unstaffed_or_unreachable_route_and_unsigned_procedure(self):
        for route in ROUTES:
            current = self.register[route]
            with self.subTest(route=route), self.assertRaisesRegex(ValueError, "owner"):
                rehearse_collection({**self.register, route: {**current, "owner": ""}}, RIGHTS, INCIDENT)
            for missing in ("signed-procedure", "probe", "ack"):
                evidence = dict(current["evidence"])
                del evidence[missing]
                with self.subTest(route=route, missing=missing), self.assertRaisesRegex(ValueError, missing):
                    rehearse_collection({**self.register, route: {**current, "evidence": evidence}}, RIGHTS, INCIDENT)

    def test_missing_or_cross_case_receipts_prevent_closure(self):
        for checker, log in ((review_rights, RIGHTS), (review_breach, INCIDENT)):
            for step in log:
                with self.subTest(step=step), self.assertRaises(ValueError):
                    checker({key: value for key, value in log.items() if key != step})
        with self.assertRaisesRegex(ValueError, "mismatched"):
            review_rights({**RIGHTS, "closed": INCIDENT["closed"]})

    def test_unverified_request_or_unscoped_disclosure_cannot_pass(self):
        for failure in ({"verified": False}, {"authorized": False},
                        {"disclosed": ("worker", "household")}, {"held": ()},
                        {"held": ("disputed-copy", "account")}, {"restored_access": True}):
            with self.subTest(failure=failure), self.assertRaises(ValueError):
                review_rights(RIGHTS, **failure)

    def test_missing_timezone_and_reconciliation_before_hold_release(self):
        for time in (at(70), at(80).replace(tzinfo=None)):
            with self.subTest(time=time), self.assertRaisesRegex(ValueError, "clock"):
                review_rights({**RIGHTS, "copies-reconciled": replace(RIGHTS["copies-reconciled"], time=time)})

    def test_cert_in_at_1500_and_1501_after_handover(self):  # TC-IND-006-A
        review_breach(INCIDENT)
        with self.assertRaisesRegex(ValueError, "Late CERT-In"):
            review_breach({**INCIDENT, "cert-in": replace(INCIDENT["cert-in"], time=at(361))})
        with self.assertRaisesRegex(ValueError, "Trigger reset"):
            review_breach({**INCIDENT, "aware": replace(INCIDENT["aware"], time=at(60))})

    def test_affected_people_and_board_must_each_receive_prompt_initial_notice(self):  # TC-IND-007-A
        with self.assertRaisesRegex(ValueError, "affected"):
            review_breach({**INCIDENT, **receipts("incident", {"member-C": 20})})
        for step in ("board", "member-A", "member-B"):
            with self.subTest(step=step), self.assertRaisesRegex(ValueError, "initial delay"):
                review_breach({**INCIDENT, step: replace(INCIDENT[step], time=at(21))})

    def test_incomplete_cyber_report_requires_responsible_handover_and_follow_up(self):  # TC-IND-006-A
        for step, changes in [
            ("informed", {"time": at(1)}),
            ("acknowledged", {"officer": ""}),
            ("cert-dispatch", {"checks": "known-facts"}),
            ("cert-in", {"time": at(360) + timedelta(seconds=1)}),
            ("cert-in", {"time": at(360).replace(tzinfo=None)}),
            ("handover", {"officer": "lead"}),
            ("handover", {"time": at(5)}),
            ("handover", {"time": at(11)}),
            ("supplement", {"time": at(359)}),
            ("preserved", {"ref": "mock-other-preserved"}),
            ("privacy-clearance", {"officer": "lead"}),
            ("closed", {"time": at(20)}),
        ]:
            with self.subTest(step=step), self.assertRaises(ValueError):
                review_breach({**INCIDENT, step: replace(INCIDENT[step], **changes)})
        # The same instant with a different offset does not move the reporting clock.
        receipt = replace(INCIDENT["cert-in"], time=at(360).astimezone(timezone.utc))
        self.assertEqual(review_breach({**INCIDENT, "cert-in": receipt}), INCIDENT["closed"])

    def test_failed_delivery_cannot_count_as_a_receipt(self):  # TC-IND-007-A
        for missing in ("failed-B", "escalated-B", "member-B", "remediation-verified", "privacy-clearance"):
            with self.subTest(missing=missing), self.assertRaises(ValueError):
                review_breach({k: v for k, v in INCIDENT.items() if k != missing})
        for step, bad in [
            ("member-B", INCIDENT["failed-B"]),
            ("member-B", replace(INCIDENT["member-B"], officer="inbox-A")),
            ("member-A", replace(INCIDENT["member-A"], checks="description")),
            ("escalated-B", replace(INCIDENT["escalated-B"], time=at(21))),
            ("board-detail", replace(INCIDENT["board-detail"], checks="update")),
            ("unresolved", INCIDENT["failed-B"]),
            ("private-note", INCIDENT["board"]),
        ]:
            with self.subTest(step=step), self.assertRaises(ValueError):
                review_breach({**INCIDENT, step: bad})

    def test_later_board_detail_requires_written_request_and_board_approval(self):  # TC-IND-007-A
        late = replace(INCIDENT["board-detail"], time=at(20 + 72 * 60) + timedelta(seconds=1))
        with self.assertRaisesRegex(ValueError, "Late Board"):
            review_breach({**INCIDENT, "board-detail": late})
        log = example(extended=True)
        grant = log["board-approval"]
        log["board-detail"] = replace(late, time=grant.until)
        review_breach(log)
        for missing in ("written-request", "board-approval"):
            with self.subTest(missing=missing), self.assertRaises(ValueError):
                review_breach({k: v for k, v in log.items() if k != missing})
        for change in ({"until": None}, {"until": grant.until.replace(tzinfo=None)},
                       {"until": grant.until + timedelta(minutes=1)},
                       {"time": at(499)}, {"time": late.time},
                       {"until": at(20 + 72 * 60)}, {"ref": "mock-other-approval"}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                review_breach({**log, "board-approval": replace(grant, **change)})
        with self.assertRaisesRegex(ValueError, "Late Board"):
            review_breach({**log, "board-detail": replace(late, time=grant.until + timedelta(seconds=1))})
        with self.assertRaisesRegex(ValueError, "Late CERT-In"):
            review_breach({**log, "cert-in": replace(log["cert-in"], time=at(361))})
        with self.assertRaises(ValueError):
            review_breach({**log, "written-request": replace(log["written-request"], until=at(5000))})

    def test_private_reporting_copy_rejects_duplicate_or_unexpected_input(self):  # TC-IND-007-A
        with TemporaryDirectory() as temp:
            path = Path(temp, "report.csv")
            write_example(path)
            with self.assertRaises(FileExistsError):
                write_example(path)
            self.assertEqual(read(path), INCIDENT)
            extended = Path(temp, "extension.csv")
            write_example(extended, extended=True)
            self.assertEqual(review_breach(read(extended)), INCIDENT["closed"])
            original = path.read_text(encoding="utf-8")
            for stamp in ("15:00:00.0000009+05:30", "15:00:00+04:90", "15:00:00", "09:30:00-00:00"):
                path.write_text(original.replace("15:00:00+05:30", stamp), encoding="utf-8")
                with self.subTest(stamp=stamp), self.assertRaises(ValueError):
                    read(path)
            path.write_text(original.replace("15:00:00+05:30", "15:00:00.000001+05:30"), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Late CERT-In"):
                review_breach(read(path))
            for bad in (original + original.splitlines()[1], original.replace("informed,", "extra,", 1),
                        original.replace("step,", "private,step,", 1), original.replace("informed,", "", 1),
                        original.replace(START.isoformat(), "private-note", 1)):
                path.write_text(bad, encoding="utf-8")
                with self.assertRaises(ValueError) as error:
                    read(path)
                self.assertNotIn("private-note", str(error.exception))

    def test_combined_exercise_must_use_supplied_ledger_and_hide_input(self):  # TC-IND-007-A
        drills = Path(__file__).resolve().parents[1] / "overload"
        with TemporaryDirectory() as temp:
            incident = Path(temp, "incident.csv")
            report = Path(temp, "report.csv")
            cli = [sys.executable, "-B", drills / "incident_drill.py"]
            subprocess.run([*cli, "--example", incident], check=True, capture_output=True)
            write_example(report)
            original = report.read_text(encoding="utf-8")
            subprocess.run([*cli, incident, report], check=True, capture_output=True)
            for bad in (None, original.replace(START.isoformat(), "private-note", 1),
                        original.replace("mock-exposure-privacy-clearance", "mock-exposure-cert-in")):
                args = [*cli, incident]
                if bad is not None:
                    report.write_text(bad, encoding="utf-8")
                    args.append(report)
                result = subprocess.run(args, capture_output=True, text=True)
                self.assertEqual(result.returncode, 1)
                self.assertEqual(result.stdout, "")
                self.assertNotIn("private-note", result.stderr)
                self.assertNotIn("Traceback", result.stderr)
