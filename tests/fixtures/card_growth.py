"""Seed a fresh illamhelp_cards_local API for TC-NFR-007-A, then add only out-of-area rows."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess
from urllib.request import Request, urlopen


def sql(container, statement, **values):
    command = ["docker", "exec", "-i", container, "sh", "-c",
               'exec psql -XAtq -U "${POSTGRES_USER:-postgres}" -d illamhelp_cards_local -v ON_ERROR_STOP=1 "$@"', "fixture"]
    for key, value in values.items():
        command.extend(["-v", f"{key}={value}"])
    return subprocess.check_output(command, input=statement, text=True).strip()


def credentials():
    name = os.getenv("PW_LIST_QA_USER", "")
    password = os.getenv("PW_LIST_QA_PASSWORD", "")
    if not re.fullmatch("qa[a-f0-9]{10}", name) or not re.fullmatch("Qa[a-f0-9]{24}3", password):
        raise ValueError("Generate a temporary card fixture login in the test environment.")
    return name, password


def register(port, name, password):
    fields = {
        "username": name, "password": password, "firstName": "Card", "lastName": "Viewer", "userType": "both",
        "email": name + "@example.com", "acceptanceSource": "web",
        "acceptedLegalAt": datetime.now(timezone.utc).isoformat(),
        "acceptedTermsVersion": "2026-06-14", "acceptedPrivacyPolicyVersion": "2026-06-14",
    }
    request = Request(f"http://127.0.0.1:{port}/api/auth/register", data=json.dumps(fields).encode(),
                      headers={"Content-Type": "application/json"})
    with urlopen(request, timeout=20) as response:
        if response.status != 201:
            raise ValueError("Could not register the isolated card viewer.")


# Independent deterministic worker and job IDs. Outside-area rows use the
# same trades and are newer, so forgetting the Pune filter changes page one.
SEED = (Path(__file__).resolve().parents[2] / "api-java/src/test/resources/card-growth.sql").read_text(encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--postgres-container", required=True)
    parser.add_argument("--api-port", type=int, required=True, help="Port of the isolated fixture API on loopback")
    parser.add_argument("--expand", action="store_true", help="After the baseline run, add 900 Mumbai pairs")
    args = parser.parse_args()
    viewer, password = credentials()
    container = args.postgres_container
    counts = """SELECT (SELECT count(*) FROM jobs),
                    (SELECT count(*) FROM users WHERE username ~ '^cardworker[0-9]{4}$'),
                    (SELECT count(*) FROM jobs WHERE location_label='Pune'),
                    (SELECT count(*) FROM profiles WHERE city='Pune');"""
    if args.expand:
        if sql(container, counts) != "100|100|36|36":
            parser.error("Expected the original card cohort and no other listings.")
        total = 1000
    else:
        if sql(container, "SELECT count(*) FROM users WHERE role <> 'admin'") != "0":
            parser.error("Use an empty illamhelp_cards_local database.")
        register(args.api_port, viewer, password)
        total = 100
    if sql(container, "SELECT count(*) FROM users WHERE username=:'viewer'", viewer=viewer) != "1":
        parser.error("The test login must belong to the same isolated database.")
    sql(container, SEED, cohort="", start_at=101 if args.expand else 1, total=total)
    if sql(container, counts) != f"{total}|{total}|36|36":
        raise ValueError("Unexpected inventory. Check the isolated cohort before measuring.")
    print(f"Prepared {total} jobs and {total} workers, with 36 of each in Pune.")
