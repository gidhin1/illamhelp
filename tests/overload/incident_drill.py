"""TC-OPS-013-A. Validate missed-ack exercise logs offline, without printing their contents."""
import csv
from pathlib import Path
import sys

COLUMNS = (
    "exercise severity commander deputy primary backup delivered escalated ack_by ack_at "
    "custodian evidence contained stakeholders updates verified recovery_receipt privacy_decision "
    "privacy_clearance business_owner decision closed action action_owner due"
).split()
# Proposed local drill minutes from first detection. These do not set reporting deadlines.
SCHEDULE = {
    "SEV-1": (2, 10, "safety"),
    "SEV-2": (5, 15, "operations"),
    "SEV-3": (10, 30, "market-ops"),
    "SEV-4": (30, 60, "dependency-owner"),
}
EXERCISES = {
    "exposure": "SEV-1", "identity": "SEV-2", "market": "SEV-3",
    "stream": "SEV-2", "standby": "SEV-4",
}


def examples():
    """Author synthetic cases in memory. Never read an incident log to produce an example."""
    rows = []
    for case, primary, backup, action in (
        ("exposure", "access", "security", "review-link-lifetime"),
        ("identity", "issuer", "platform", "exercise-issuer-failover"),
        ("market", "api", "platform", "review-lane-budgets"),
        ("stream", "relay", "messaging", "verify-headroom"),
        ("standby", "storage", "platform", "repeat-isolation"),
    ):
        severity = EXERCISES[case]
        escalate, interval, audience = SCHEDULE[severity]
        rows.append(dict(
            exercise=case, severity=severity, commander="duty-lead", deputy="deputy",
            primary=primary, backup=backup, delivered="0", escalated=str(escalate),
            ack_by=backup, ack_at=str(escalate + 1), custodian="scribe", evidence=f"mock-{case}",
            contained=str(escalate + 2), stakeholders=audience, updates=f"{interval} {2 * interval}",
            verified=str(2 * interval + 1), recovery_receipt=f"mock-recovery-{case}",
            privacy_decision="approved" if case == "exposure" else "not-required",
            privacy_clearance="mock-privacy" if case == "exposure" else "",
            business_owner="business-lead", decision="approved", closed=str(2 * interval + 2),
            action=action, action_owner=primary, due=str(12 * interval),
        ))
    return rows


def write_example(path):
    with path.open("x", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=COLUMNS)
        writer.writeheader()
        writer.writerows(examples())


def check(rows):
    if len(rows) != len(EXERCISES) or {row.get("exercise") for row in rows} != EXERCISES.keys():
        raise ValueError("Run each of the five injects exactly once")
    for row in rows:
        case = row["exercise"]

        def require(condition, message):
            if not condition:
                raise ValueError(f"{case} · {message}")

        def minute(value):
            require(value.isascii() and value.isdecimal() and len(value) <= 7, "Invalid elapsed minutes")
            return int(value)

        require(None not in row, "Unexpected extra columns")
        for field, value in row.items():
            require(value is not None and value == value.strip() and (value or field == "privacy_clearance"),
                    "Missing or malformed record")
        severity = EXERCISES[case]
        require(row["severity"] == severity, "Check impact against the inject")
        escalation, interval, audience = SCHEDULE[severity]
        roles = {key: row[key].casefold() for key in
                 ("commander", "deputy", "primary", "backup", "ack_by", "business_owner", "action_owner")}
        require(roles["commander"] != roles["deputy"], "Assign a deputy")
        require(roles["primary"] != roles["backup"] == roles["ack_by"], "Require backup acknowledgement")
        received, escalated, ack, contained, verified, closed, due = (
            minute(row[field]) for field in ("delivered", "escalated", "ack_at", "contained", "verified", "closed", "due")
        )
        require(received < escalated == escalation, "Escalate at the missed deadline")
        require(escalated <= ack <= escalated + escalation, "Backup missed acknowledgement")
        require(contained <= verified and ack <= verified <= closed < due, "Check response and follow-up order")
        updates = [minute(value) for value in row["updates"].split()]
        require(row["stakeholders"] == audience and updates and updates[0] <= interval,
                "Missing stakeholder update")
        require(all(0 < b - a <= interval for a, b in zip(updates, updates[1:]))
                and 0 <= closed - updates[-1] <= interval, "Late or unordered updates")
        require(row["evidence"] != row["recovery_receipt"], "Separate recovery evidence required")
        if case == "exposure":
            require(row["privacy_decision"] == "approved" and row["privacy_clearance"].startswith("mock-")
                    and len(row["privacy_clearance"]) > 5, "Missing simulated privacy clearance")
            require(row["privacy_clearance"] not in {row["evidence"], row["recovery_receipt"]},
                    "Separate privacy clearance required")
        else:
            require(row["privacy_decision"] == "not-required" and not row["privacy_clearance"],
                    "Unexpected reporting status for this inject")
        require(row["decision"] == "approved" and roles["business_owner"] not in
                {roles[name] for name in ("commander", "deputy", "primary", "backup", "action_owner")},
                "Independent business recovery decision required")


def read(path):
    with path.open(encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        if reader.fieldnames != COLUMNS:
            raise ValueError("Use the exercise template columns")
        return list(reader)


if __name__ == "__main__":
    try:
        if len(sys.argv) == 3 and sys.argv[1] == "--example":
            write_example(Path(sys.argv[2]))
            raise SystemExit(0)
        if len(sys.argv) > 2:
            raise SystemExit("Supply one private rehearsal CSV or --example NEW_PATH")
        check(read(Path(sys.argv[1])) if len(sys.argv) == 2 else examples())
    except FileExistsError:
        raise SystemExit("Choose a new output file. Existing data was preserved.") from None
    except (OSError, UnicodeError, csv.Error):
        raise SystemExit("Cannot read or write rehearsal log") from None
    except ValueError as problem:
        raise SystemExit(str(problem)) from None
    print("Five local rehearsal records passed structural and timing checks. Operator sign-off is separate.")
