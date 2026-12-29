"""Create the P10 local QA cohort in an empty illamhelp_p10_local database."""
import argparse
import datetime
import json
import time
import uuid
import os
from pathlib import Path
import secrets
import subprocess
from urllib.request import Request, urlopen

from verified_member import register_member

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--api-port", type=int, default=4000)
parser.add_argument("--postgres-container", default="illamhelp-postgres")
parser.add_argument("--account-file", type=Path, required=True)
args = parser.parse_args()
if args.account_file.exists():
    parser.error("Choose a new private account file for this run.")


def sql(statement, **variables):
    command = ["docker", "exec", "-i", args.postgres_container, "sh", "-c",
               'exec psql -X -At -U "$POSTGRES_USER" -d illamhelp_p10_local -v ON_ERROR_STOP=1 "$@"', "fixture"]
    for key, value in variables.items():
        command.extend(["-v", f"{key}={value}"])
    return subprocess.check_output(command, input=statement, text=True).strip()


def post(path, fields, token=None):
    headers = {"Content-Type": "application/json"}
    if path == "/jobs" or path.startswith(("/jobs/", "/connections/")):
        headers["Idempotency-Key"] = f"{int(time.time())}.{uuid.uuid4()}"
    if token:
        headers["Authorization"] = "Bearer " + token
    request = Request(f"http://127.0.0.1:{args.api_port}/api" + path, headers=headers,
                      data=json.dumps(fields).encode())
    with urlopen(request, timeout=20) as response:
        return json.load(response)


def member():
    username = "qa" + secrets.token_hex(5)
    password = "Qa" + secrets.token_hex(12) + "3"
    response = register_member(args.api_port, {
        "username": username, "password": password, "firstName": "Test", "lastName": "Member",
        "userType": "both",
        "acceptedLegalAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "acceptanceSource": "mobile",
        "acceptedTermsVersion": "2026-06-14", "acceptedPrivacyPolicyVersion": "2026-06-14",
    })
    return username, password, response["accessToken"]


def job(title, category, city, token):
    return post("/jobs", {"category": category, "title": title, "description": "Repair the kitchen plumbing",
                          "locationText": "Private test address", "locationLabel": city, "visibility": "public"}, token)["id"]


if sql("SELECT count(*) FROM users") != "0":
    parser.error("This fixture uses a fresh illamhelp_p10_local database.")
viewer, password, viewer_token = member()
other, _, poster_token = member()
if sql("SELECT count(*) FROM users WHERE username IN (:'viewer', :'other')", viewer=viewer, other=other) != "2":
    parser.error("Point the local API at illamhelp_p10_local before creating job fixtures.")
jobs = [job(f"P10 pipe {n:02}", "Appliance repair" if n <= 10 else "Plumbing",
            "Mumbai" if n == 25 else "Pune", poster_token) for n in range(1, 26)]
own = job("P10 own job", "Painting", "Pune", viewer_token)
booked = job("P10 booked", "Plumbing", "Pune", poster_token)
sql("""
BEGIN;
INSERT INTO users(role,username)
SELECT 'both', prefix||lpad(n::text,2,'0') FROM generate_series(1,25) n, (VALUES ('p10plumber'),('p10connected')) p(prefix);
INSERT INTO profiles(user_id,first_name,city,service_categories)
SELECT id,'P10 worker','Pune',ARRAY['plumber'] FROM users WHERE username LIKE 'p10plumber%';
INSERT INTO profiles(user_id,first_name,city) SELECT id,'P10 peer','Pune' FROM users WHERE username LIKE 'p10connected%';
UPDATE profiles SET city='Pune',service_categories=ARRAY['plumber'] WHERE user_id=(SELECT id FROM users WHERE username=:'other');
INSERT INTO connections(user_a_id,user_b_id,requested_by_user_id,status,decided_at)
SELECT least(u.id,v.id),greatest(u.id,v.id),v.id,'accepted',now()
FROM users u,users v WHERE v.username=:'viewer' AND u.username LIKE 'p10connected%';
INSERT INTO job_applications(job_id,provider_user_id,status) SELECT :'booked',id,'accepted' FROM users WHERE username=:'viewer';
UPDATE jobs j SET status='accepted',accepted_application_id=a.id,assigned_provider_user_id=a.provider_user_id
FROM job_applications a WHERE a.job_id=j.id AND j.id=:'booked';
INSERT INTO jobs(seeker_user_id,category,title,description,location_text,location_label,created_at)
SELECT owner.id,'Painting','P10 posted history '||lpad(n::text,2,'0'),'Paint a room','Private test address','Pune',now()-n*interval '1 day'
FROM users owner,generate_series(1,25) n WHERE owner.username=:'viewer';
WITH booked_history AS (
  INSERT INTO jobs(seeker_user_id,category,title,description,location_text,location_label,created_at)
  SELECT poster.id,'Painting','P10 assigned history '||lpad(n::text,2,'0'),
         'Paint a room','Private test address','Pune',now()-n*interval '1 day'
  FROM users poster, generate_series(1,25) n
  WHERE poster.username=:'other'
  RETURNING id,created_at
)
INSERT INTO job_applications(job_id,provider_user_id,status,created_at)
SELECT j.id,worker.id,'accepted',j.created_at FROM booked_history j,users worker WHERE worker.username=:'viewer';
UPDATE jobs j SET accepted_application_id=a.id, assigned_provider_user_id=a.provider_user_id, status='accepted' FROM job_applications a
WHERE a.job_id=j.id AND j.title LIKE 'P10 assigned history %';
COMMIT;
""", viewer=viewer, other=other, booked=booked)
with os.fdopen(os.open(args.account_file, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as out:
    json.dump(dict(username=viewer, password=password, other=other, jobs=jobs, own=own), out)
print("Local list fixture ready. The supplied private file holds the test login.")
