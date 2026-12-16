"""Check DAT-001 coverage or list first-collection blockers. No external I/O."""
import argparse
import csv
from datetime import date, datetime
from pathlib import Path
import re
import sys
from zoneinfo import ZoneInfo

if __package__:
    from .privacy_fields import inventory
else:
    from privacy_fields import inventory

ROOT = Path(__file__).resolve().parents[1]
HEADERS = {
    "fields": "surface record field class_id",
    "classes": "id owner purpose authority origin recipients location key_owner access_log trigger minimum maximum disposal hold restore",
    "processors": "id service mode role classes locations transfers subprocessors retention breach isolation owner exit source status",
    "copies": "id class_id processor fields expiry disposal source",
    "obligations": "id starts clause applicability owner evidence reviewed source",
    "controls": "id owner required_evidence reference",
}
CONTROLS = set("""
operator authority dates retention restore access processors exit rights-channel rights-drill breach-owner breach-drill
""".split())
SOURCES = {"spdi", "cert", "commencement", "manager", "rules", "order"}
BOUNDARIES = set("""
hosting app device members staff postgres keycloak smtp google-login facebook-login apple-login
storage scanner redis nats opensearch opa observability web-analytics native-analytics
backups keys support github build-inputs stores
""".split())
DUTIES = set("transition incident publication manager scope security retention eligibility rights transfer enforcement".split())
AUTHORITIES = set("""
enrol login receipt listing sharing nearby market relationship upload safety verify notice security
replay rights control optional preference recovery delivery
""".split())


def load(directory):
    tables = {}
    for name, header in HEADERS.items():
        table = tables[name] = {}
        with (directory / f"{name}.csv").open(encoding="utf-8", newline="") as stream:
            reader = csv.DictReader(stream, strict=True)
            if reader.fieldnames != header.split():
                raise ValueError(f"Unexpected columns in {name}")
            for row in reader:
                if None in row or any(not v or v.strip() != v or v.lower() in {"tbd", "?", "-"} for v in row.values()):
                    raise ValueError(f"Missing or malformed {name} entry at line {reader.line_num}")
                key = (row["surface"], row["record"], row["field"]) if name == "fields" else row["id"]
                if key in table:
                    raise ValueError(f"Duplicate {name} key {key}")
                table[key] = row
        if not table:
            raise ValueError(f"Empty register: {name}")
    return tables


def require_exact(label, actual, expected):
    if actual != expected:
        raise ValueError(f"{label}: missing {sorted(expected - actual)[:4]}, unexpected {sorted(actual - expected)[:4]}")


def validate(tables, root=ROOT):
    fields, classes = tables["fields"], tables["classes"]
    processors, copies = tables["processors"], tables["copies"]
    require_exact("Source fields", set(fields), inventory(root))
    require_exact("Controls", set(tables["controls"]), CONTROLS)
    require_exact("Processor inventory", set(processors), BOUNDARIES)
    require_exact("Obligations", set(tables["obligations"]), DUTIES)
    require_exact("Class references", {row["class_id"] for rows in (fields, copies) for row in rows.values()}, set(classes))
    for key, row in classes.items():
        if (row["hold"] not in {"isolated", "case", "never"} or row["restore"] not in {"discard", "reconcile", "rebuild"}
                or row["authority"] not in AUTHORITIES):
            raise ValueError(f"Unknown processing rule: {key}")
        bounds = row["minimum"], row["maximum"]
        if key == "operational":
            if bounds != ("n/a", "n/a") or row["authority"] != "control":
                raise ValueError("Review operational data for personal content")
        elif row["authority"] == "control" or (bounds != ("pending", "pending") and
                (not all(re.fullmatch(r"[0-9]+", v) for v in bounds) or int(bounds[0]) > int(bounds[1]))):
            raise ValueError(f"Invalid retention bounds: {key}")
    for name in ("processors", "copies"):
        for key, row in tables[name].items():
            path = (root / row["source"]).resolve()
            if not path.is_relative_to(root.resolve()) or not path.is_file() or Path(row["source"]).is_absolute():
                raise ValueError(f"Missing local source: {key}")
    handled = set()
    for key, row in processors.items():
        assigned = row["classes"].split()
        if (row["status"] not in {"internal", "unverified", "verified", "disabled"}
                or row["mode"] not in {"core", "optional", "planned", "build"}
                or (row["mode"] == "core" and row["status"] == "disabled")
                or not set(assigned) <= classes.keys() or len(assigned) != len(set(assigned))):
            raise ValueError(f"Invalid processing boundary: {key}")
        handled.update(assigned)
    require_exact("Processor class coverage", handled, set(classes))
    require_exact("Copy class coverage", {row["class_id"] for row in copies.values()}, set(classes))
    require_exact("Copy processor coverage", {row["processor"] for row in copies.values()}, set(processors))
    for key, row in copies.items():
        boundary = processors.get(row["processor"])
        if boundary is None or row["class_id"] not in boundary["classes"].split():
            raise ValueError(f"Unmapped processor or class for copy: {key}")
    for key, row in tables["obligations"].items():
        date.fromisoformat(row["starts"])
        date.fromisoformat(row["reviewed"])
        if row["source"] not in SOURCES:
            raise ValueError(f"Unknown legal source: {key}")
    for key, row in tables["controls"].items():
        if row["reference"] != "pending" and not re.fullmatch(r"evidence-[a-z0-9-]{6,64}", row["reference"]):
            raise ValueError(f"Use a private evidence reference for {key}")


def applicable(tables, when):
    """Return review scope. Scheduled reassessments never silently drop earlier protections."""
    return {key for key, row in tables["obligations"].items() if date.fromisoformat(row["starts"]) <= when}


def blockers(tables, when):
    cutoff = min(when, datetime.now(ZoneInfo("Asia/Kolkata")).date())
    for key, row in tables["controls"].items():
        if row["reference"] == "pending":
            yield f"control/{key}"
    for key, row in tables["classes"].items():
        if "pending" in (row["minimum"], row["maximum"]):
            yield f"retention/{key}"
    for key, row in tables["processors"].items():
        if row["status"] == "unverified":
            yield f"processor/{key}"
    for key in applicable(tables, when):
        row = tables["obligations"][key]
        if not date.fromisoformat(row["starts"]) <= date.fromisoformat(row["reviewed"]) <= cutoff:
            yield f"commencement-recheck/{key}"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--collection", type=date.fromisoformat, metavar="YYYY-MM-DD",
                        help="also test documentary readiness for a proposed India collection date")
    args = parser.parse_args(argv)
    try:
        tables = load(ROOT / "docs/privacy")
        validate(tables)
    except (OSError, csv.Error, ValueError) as error:
        print(f"Privacy register failed: {error}", file=sys.stderr)
        return 1
    print("Checked", ", ".join(f"{len(rows)} {name}" for name, rows in tables.items()))
    if args.collection:
        print("Review scope:", ", ".join(sorted(applicable(tables, args.collection))))
        missing = sorted(blockers(tables, args.collection))
        if missing:
            print(f"Collection blocked ({len(missing)}):", ", ".join(missing))
            return 2
        print("Documentary checks complete. Independent verification and gate approval still required.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
