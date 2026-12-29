"""Create two independent owner journeys on a fresh local APP-003 test database."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import secrets
import subprocess
import time
from urllib.request import Request, urlopen
import uuid

from verified_member import register_member


def sql(statement, **variables):
    command = ["docker", "exec", "-i", args.postgres_container, "psql", "-XAt", "-U", "postgres",
               "-d", "illamhelp_applicants_local", "-v", "ON_ERROR_STOP=1"]
    for key, value in variables.items():
        command.extend(["-v", f"{key}={value}"])
    return subprocess.check_output(command, input=statement, text=True).strip()


def post(path, fields, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers.update({"Authorization": "Bearer " + token,
                        "Idempotency-Key": f"{int(time.time())}.{uuid.uuid4()}"})
    request = Request(f"http://127.0.0.1:{args.api_port}/api" + path, headers=headers,
                      data=json.dumps(fields).encode())
    with urlopen(request, timeout=20) as response:
        return json.load(response)


def owner(platform):
    username = "qa" + secrets.token_hex(5)
    password = "Qa" + secrets.token_hex(12) + "3"
    session = register_member(args.api_port, {
        "username": username, "password": password, "firstName": "Test", "lastName": "Poster",
        "userType": "both",
        "acceptedLegalAt": datetime.now(timezone.utc).isoformat(), "acceptanceSource": platform,
        "acceptedTermsVersion": "2026-06-14", "acceptedPrivacyPolicyVersion": "2026-06-14",
    })
    if sql("SELECT count(*) FROM users WHERE username=:'name'", name=username) != "1":
        raise ValueError("Point the API at the isolated applicant fixture database.")
    job = post("/jobs", {
        "category": "Plumbing", "title": "Applicant review " + platform,
        "description": "Repair the kitchen plumbing", "locationText": "Test address",
        "locationLabel": "Pune", "visibility": "public"
    }, session["accessToken"])
    return {"PW_APPLICANT_USER": username, "PW_APPLICANT_PASSWORD": password,
            "PW_APPLICANT_JOB": job["id"], "PW_APPLICANT_OLDEST": "appworker001"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api-port", type=int, default=4180)
    parser.add_argument("--postgres-container", default="illamhelp-app003-qa")
    parser.add_argument("--account-file", type=Path, required=True)
    args = parser.parse_args()
    if args.account_file.exists() or sql("SELECT count(*) FROM users") != "0":
        parser.error("Use a new private output path and an empty illamhelp_applicants_local database.")
    owners = {platform: owner(platform) for platform in ("web", "mobile")}
    sql("""
    BEGIN;
    INSERT INTO users(role, username)
    SELECT 'both', 'appworker'||lpad(n::text,3,'0') FROM generate_series(1,101) n;
    INSERT INTO profiles(user_id, first_name, city, service_categories)
    SELECT id, 'Worker '||right(username,3), 'Pune', ARRAY['plumber'] FROM users WHERE username LIKE 'appworker%';
    INSERT INTO job_applications(id,job_id,provider_user_id,message,created_at)
    SELECT (prefix || lpad(right(u.username,3),12,'0'))::uuid, job::uuid, u.id,
           'Application '||right(u.username,3), now() - interval '1 minute'
    FROM users u CROSS JOIN (VALUES
      ('10000000-0000-4000-8000-', :'web'), ('20000000-0000-4000-8000-', :'mobile')
    ) AS fixtures(prefix,job)
    WHERE u.username LIKE 'appworker%';
    COMMIT;
    """, **{platform: info["PW_APPLICANT_JOB"] for platform, info in owners.items()})
    with os.fdopen(os.open(args.account_file, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as out:
        json.dump(owners, out)
    print("Two jobs prepared with 101 tied applications each. Credentials saved to the private account file.")
