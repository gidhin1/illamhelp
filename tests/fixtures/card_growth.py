"""Seed a fresh illamhelp_cards_local API for TC-NFR-007-A, then add only out-of-area rows."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import secrets
import subprocess
from urllib.request import Request, urlopen


def sql(container, statement, **values):
    command = ["docker", "exec", "-i", container, "sh", "-c",
               'exec psql -XAtq -U "${POSTGRES_USER:-postgres}" -d illamhelp_cards_local -v ON_ERROR_STOP=1 "$@"', "fixture"]
    for key, value in values.items():
        command.extend(["-v", f"{key}={value}"])
    return subprocess.check_output(command, input=statement, text=True).strip()


def register(port, path):
    name = "qa" + secrets.token_hex(5)
    account = {"username": name, "password": "Qa" + secrets.token_hex(12) + "3"}
    fields = {
        **account, "firstName": "Card", "lastName": "Viewer", "userType": "both",
        "email": name + "@example.com", "acceptanceSource": "web",
        "acceptedLegalAt": datetime.now(timezone.utc).isoformat(),
        "acceptedTermsVersion": "2026-06-14", "acceptedPrivacyPolicyVersion": "2026-06-14",
    }
    request = Request(f"http://127.0.0.1:{port}/api/auth/register", data=json.dumps(fields).encode(),
                      headers={"Content-Type": "application/json"})
    with urlopen(request, timeout=20), os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as out:
        json.dump(account, out)
    return name


# Independent deterministic worker and job IDs. Outside-area rows use the
# same trades and are newer, so forgetting the Pune filter changes page one.
SEED = """
BEGIN;
CREATE TEMP TABLE cohort ON COMMIT DROP AS
SELECT n, lpad(n::text,4,'0') serial, md5('worker-'||n)::uuid worker,
       CASE WHEN n <= 36 THEN 'Pune' ELSE 'Mumbai' END city,
       CASE WHEN n=1 THEN 'Plumbing' WHEN n<=11 THEN 'Painting' WHEN n<=36 THEN 'Electrical'
            ELSE (ARRAY['Plumbing','Painting','Electrical'])[1+n%3] END trade
FROM generate_series(:start_at, :total) n;
INSERT INTO users(id, role, username)
SELECT worker, 'both', 'cardworker'||serial FROM cohort;
INSERT INTO profiles(user_id, first_name, city, service_categories)
SELECT worker, 'Worker '||serial, city, ARRAY[trade] FROM cohort;
INSERT INTO jobs(id, seeker_user_id, category, title, description, location_text, location_label, created_at)
SELECT md5('job-'||n)::uuid, worker, trade, 'Repair '||serial, 'Repair in the kitchen',
       'Private fixture address', city, timestamptz '2026-01-01 00:00:00+00' + n*interval '1 second'
FROM cohort;
COMMIT;
ANALYZE jobs;
ANALYZE job_discover_postings;
ANALYZE people_worker_postings;
ANALYZE connection_search_documents;
ANALYZE users;
ANALYZE profiles;
ANALYZE connections;
ANALYZE account_deletions;
"""


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--postgres-container", required=True)
    parser.add_argument("--api-port", type=int, required=True, help="Port of the isolated fixture API on loopback")
    parser.add_argument("--account-file", type=Path, required=True)
    parser.add_argument("--expand", action="store_true", help="After the baseline run, add 900 Mumbai pairs")
    args = parser.parse_args()
    container = args.postgres_container
    counts = """SELECT (SELECT count(*) FROM jobs),
                    (SELECT count(*) FROM users WHERE username ~ '^cardworker[0-9]{4}$'),
                    (SELECT count(*) FROM jobs WHERE location_label='Pune'),
                    (SELECT count(*) FROM profiles WHERE city='Pune');"""
    if args.expand:
        if sql(container, counts) != "100|100|36|36":
            parser.error("Expected the original card cohort and no other listings.")
        viewer = json.loads(args.account_file.read_text())["username"]
        total = 1000
    else:
        if args.account_file.exists() or sql(container, "SELECT count(*) FROM users WHERE role <> 'admin'") != "0":
            parser.error("Use an empty illamhelp_cards_local database and a new private account path.")
        viewer = register(args.api_port, args.account_file)
        total = 100
    if sql(container, "SELECT count(*) FROM users WHERE username=:'viewer'", viewer=viewer) != "1":
        parser.error("The test login must belong to the same isolated database.")
    sql(container, SEED, start_at=101 if args.expand else 1, total=total)
    if sql(container, counts) != f"{total}|{total}|36|36":
        raise ValueError("Unexpected inventory. Check the isolated cohort before measuring.")
    print(f"Prepared {total} jobs and {total} workers, with 36 of each in Pune.")
