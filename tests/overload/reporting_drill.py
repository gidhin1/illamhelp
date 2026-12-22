"""Offline reporting exercise for one fictional exposure. No destinations or notice content."""
import csv
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
import sys

START = datetime(2027, 6, 1, 9, tzinfo=timezone(timedelta(hours=5, minutes=30)))


def at(minutes):
    return START + timedelta(minutes=minutes)


@dataclass(frozen=True)
class Record:
    ref: str
    time: datetime
    officer: str
    checks: str = ""
    until: datetime | None = None


# Only these synthetic roles and field labels belong in the rehearsal ledger.
# The times are examples. The two original trigger times are fixed by the inject.
MEMBER = "description consequences mitigation protective-steps contact"
STEPS = {
    "informed": (0, "security", "covered"),
    "acknowledged": (1, "lead", ""),
    "preserved": (3, "custodian", "scoped"),
    "contained": (10, "lead", ""),
    "cert-dispatch": (11, "lead", "known-facts missing-facts"),
    "aware": (20, "privacy", "scope-A-B"),
    "board": (20, "board-inbox", "nature extent timing location impact"),
    "member-A": (20, "inbox-A", MEMBER),
    "failed-B": (20, "inbox-B", "failed"),
    "escalated-B": (20, "privacy", "fallback"),
    "member-B": (20, "alternate-B", MEMBER),
    "handover": (60, "deputy", "original-clocks"),
    "cert-in": (360, "cert-inbox", "received"),
    "supplement": (400, "deputy", "remaining-facts receipt"),
    "board-detail": (20 + 72 * 60, "board-inbox",
                     "update circumstances mitigation findings prevention member-report"),
    "remediation-verified": (20 + 73 * 60, "security", ""),
    "privacy-clearance": (20 + 74 * 60, "independent-reviewer", "receipts-reconciled"),
    "closed": (21 + 74 * 60, "business-owner", ""),
}
EXTENSION = {
    "written-request": (500, "privacy", "written"),
    "board-approval": (600, "board-inbox", "granted"),
}
# The exercise controller supplies this mock grant, independently of the operator's CSV.
GRANTED_UNTIL = at(20 + 73 * 60)


def example(extended=False):
    steps = STEPS | EXTENSION if extended else STEPS
    log = {}
    for key, (minute, officer, checks) in steps.items():
        time = GRANTED_UNTIL if extended and key == "board-detail" else at(minute)
        until = GRANTED_UNTIL if key == "board-approval" else None
        log[key] = Record("mock-exposure-" + key, time, officer, checks, until)
    return log


def review_breach(log):
    """Require successful mock deliveries, not just attempts. Return the closure receipt."""
    if {key for key in log if key.startswith("member-")} != {"member-A", "member-B"}:
        raise ValueError("Incorrect affected group")
    steps = STEPS | EXTENSION if EXTENSION.keys() & log.keys() else STEPS
    if log.keys() != steps.keys():
        raise ValueError("Missing or unexpected incident steps")
    for key, (_, officer, checks) in steps.items():
        row = log[key]
        if row.ref != "mock-exposure-" + key or row.officer != officer or row.checks != checks:
            raise ValueError("Unmatched receipt, responder or checks for " + key)
        if row.time.utcoffset() is None or (row.until is not None and row.until.utcoffset() is None):
            raise ValueError("Clock offset required")
        if (key == "board-approval") != (row.until is not None):
            raise ValueError("Only the Board grant supplies an extension deadline")
    times = {step: row.time for step, row in log.items()}

    def ordered(*keys):
        if any(times[a] > times[b] for a, b in zip(keys, keys[1:])):
            raise ValueError("Out-of-order evidence for " + keys[-1])

    if times["informed"] != START or times["aware"] != at(20):
        raise ValueError("Trigger reset")
    # The receipt is the conservative proof used in this exercise.
    if times["cert-in"] > times["informed"] + timedelta(hours=6):
        raise ValueError("Late CERT-In receipt")
    ordered("informed", "acknowledged", "preserved", "contained", "handover", "supplement")
    ordered("aware", "handover")
    ordered("acknowledged", "cert-dispatch", "handover")
    ordered("cert-dispatch", "cert-in", "supplement", "privacy-clearance")

    # Immediately available mock inboxes, including an instant fallback.
    for key in ("board", "member-A", "failed-B", "escalated-B", "member-B"):
        if times[key] != times["aware"]:
            raise ValueError("Unexplained initial delay")
    deadline = times["aware"] + timedelta(hours=72)
    if "board-approval" in log:
        ordered("aware", "written-request", "board-approval", "board-detail")
        grant = log["board-approval"]
        if grant.time > deadline or grant.until != GRANTED_UNTIL:
            raise ValueError("Invalid Board extension")
        deadline = grant.until
    if times["board-detail"] > deadline:
        raise ValueError("Late Board detail")
    ordered("aware", "board-detail", "privacy-clearance", "closed")
    ordered("contained", "remediation-verified", "privacy-clearance")
    ordered("aware", "remediation-verified")
    return log["closed"]


HEADER = ["step", "reference", "time", "officer", "checks", "granted_until"]
TIMESTAMP = re.compile(
    r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?[+-](?:[01]\d|2[0-3]):[0-5]\d",
    re.ASCII,
)


def timestamp(value):
    # fromisoformat silently truncates extra precision at a deadline.
    if not TIMESTAMP.fullmatch(value) or value.endswith("-00:00"):
        raise ValueError("Use an explicit UTC offset and at most microsecond precision")
    return datetime.fromisoformat(value)


def write_example(path, *, extended=False):
    with path.open("x", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(HEADER)
        for step, row in example(extended).items():
            writer.writerow([step, row.ref, row.time.isoformat(), row.officer, row.checks,
                             row.until.isoformat() if row.until else ""])


def read(path):
    result = {}
    with path.open(encoding="utf-8", newline="") as handle:
        rows = csv.reader(handle, strict=True)
        if next(rows, None) != HEADER:
            raise ValueError("Unexpected reporting columns")
        for cells in rows:
            if len(cells) != len(HEADER):
                raise ValueError("Malformed reporting row")
            step, ref, time, officer, checks, until = cells
            if step in result or step not in STEPS | EXTENSION:
                raise ValueError("Duplicate or unknown reporting step")
            try:
                result[step] = Record(ref, timestamp(time), officer, checks,
                                      timestamp(until) if until else None)
            except ValueError:
                raise ValueError("Malformed reporting time") from None
    return result


if __name__ == "__main__":
    try:
        if len(sys.argv) == 3 and sys.argv[1] in ("--example", "--extended"):
            write_example(Path(sys.argv[2]), extended=sys.argv[1] == "--extended")
            raise SystemExit(0)
        if len(sys.argv) > 2:
            raise SystemExit("Supply a private CSV, --example NEW_PATH or --extended NEW_PATH")
        review_breach(read(Path(sys.argv[1])) if len(sys.argv) == 2 else example())
    except FileExistsError:
        raise SystemExit("Choose a new file. Existing data was preserved.") from None
    except (OSError, UnicodeError, csv.Error):
        raise SystemExit("Cannot read or write the reporting exercise") from None
    except ValueError as error:
        raise SystemExit(str(error)) from None
    print("Mock cyber and breach receipts reconciled. Operational approval is separate.")
