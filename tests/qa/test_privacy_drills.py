"""TC-IND-002-B. Local tabletop model only. No real contacts, payloads or approvals."""
import csv
from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone
from pathlib import Path
import unittest


# A future scenario in which both incident regimes have been assessed as applicable.
START = datetime(2027, 6, 1, 9, tzinfo=timezone(timedelta(hours=5, minutes=30)))


def at(minutes):
    return START + timedelta(minutes=minutes)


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


INCIDENT = receipts("incident", {
    "informed": 0, "preserved": 3, "contained": 10, "aware": 20,
    "board": 20, "member-A": 20, "member-B": 20, "handover": 60,
    "cert-in": 360, "supplement": 400, "board-detail": 20 + 72 * 60,
    "remediation-verified": 20 + 73 * 60, "closed": 20 + 74 * 60,
})


def review_breach(log, *, extension_until=None):
    # The original trigger survives handover. The incident and privacy clocks
    # run independently, including when initial facts are incomplete.
    check_path("incident", log, "informed", "preserved", "contained", "handover", "closed")
    check_path("incident", log, "informed", "cert-in", "supplement", "closed")
    check_path("incident", log, "informed", "aware")
    if log["informed"].time != START or log["aware"].time != at(20):
        raise ValueError("Trigger reset")
    if log["cert-in"].time > log["informed"].time + timedelta(hours=6):
        raise ValueError("Late CERT-In receipt")

    affected = {"member-A", "member-B"}
    if {step for step in log if step.startswith("member-")} != affected:
        raise ValueError("Incorrect affected group")
    for recipient in ("board", *affected):
        check_path("incident", log, "aware", recipient, "board-detail",
                   "remediation-verified", "closed")
        # In this fixture all channels are ready at awareness. There is no
        # simulated delivery latency and no invented legal grace period.
        if log[recipient].time != log["aware"].time:
            raise ValueError("Unexplained initial delay")

    deadline = log["aware"].time + timedelta(hours=72)
    if extension_until is not None:
        check_path("incident", log, "aware", "written-request", "board-approval", "board-detail")
        if log["board-approval"].time > deadline or extension_until <= deadline:
            raise ValueError("Invalid Board extension")
        deadline = extension_until
    if log["board-detail"].time > deadline:
        raise ValueError("Late Board detail")
    return log["closed"]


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

    def test_first_collection_requires_both_routes_and_closure_proof(self):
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

    def test_cert_in_at_1500_and_1501_after_handover(self):
        review_breach(INCIDENT)
        with self.assertRaisesRegex(ValueError, "Late CERT-In"):
            review_breach({**INCIDENT, "cert-in": replace(INCIDENT["cert-in"], time=at(361))})
        with self.assertRaisesRegex(ValueError, "Trigger reset"):
            review_breach({**INCIDENT, "aware": replace(INCIDENT["aware"], time=at(60))})

    def test_affected_people_and_board_must_each_receive_prompt_initial_notice(self):
        with self.assertRaisesRegex(ValueError, "affected"):
            review_breach({**INCIDENT, **receipts("incident", {"member-C": 20})})
        for step in ("board", "member-A", "member-B"):
            with self.subTest(step=step), self.assertRaisesRegex(ValueError, "initial delay"):
                review_breach({**INCIDENT, step: replace(INCIDENT[step], time=at(21))})

    def test_later_board_detail_requires_written_request_and_board_approval(self):
        later = at(20 + 72 * 60 + 1)
        log = {**INCIDENT, "board-detail": replace(INCIDENT["board-detail"], time=later)}
        with self.assertRaisesRegex(ValueError, "Late Board"):
            review_breach(log)
        log.update(receipts("incident", {"written-request": 500}))
        with self.assertRaisesRegex(ValueError, "board-approval"):
            review_breach(log, extension_until=later)
        log.update(receipts("incident", {"board-approval": 600}))
        review_breach(log, extension_until=later)
        with self.assertRaisesRegex(ValueError, "Late CERT-In"):
            review_breach({**log, **receipts("incident", {"cert-in": 361})}, extension_until=later)
