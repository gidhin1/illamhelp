"""Create independent applicant and paused booking journeys on a fresh local database."""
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
    INSERT INTO users(role, username, verified)
    SELECT 'both', 'appworker'||lpad(n::text,3,'0'), true FROM generate_series(1,101) n;
    INSERT INTO profiles(user_id, first_name, city, service_categories)
    SELECT id, 'Worker '||right(username,3), 'Pune', ARRAY['plumber'] FROM users WHERE username LIKE 'appworker%';
    INSERT INTO job_applications(id,job_id,provider_user_id,message,created_at)
    SELECT (prefix || lpad(right(u.username,3),12,'0'))::uuid, job::uuid, u.id,
           'Application '||right(u.username,3), now() - interval '1 minute'
    FROM users u CROSS JOIN (VALUES
      ('10000000-0000-4000-8000-', :'web'), ('20000000-0000-4000-8000-', :'mobile')
    ) AS fixtures(prefix,job)
    WHERE u.username LIKE 'appworker%';

    -- Each poster is also the worker on an independent paused booking. The
    -- synthetic staff approval remains in history after badge withdrawal.
    CREATE TEMP TABLE paused ON COMMIT DROP AS
    SELECT gen_random_uuid() AS job, seeker_user_id AS worker,
           CASE WHEN id=:'web' THEN 'Paused booking web' ELSE 'Paused booking mobile' END AS title
    FROM jobs WHERE id IN (:'web', :'mobile');
    INSERT INTO jobs(id, seeker_user_id, title, category, description, location_text)
    SELECT p.job, u.id, p.title, 'Plumbing', 'Inspect the kitchen tap', 'Pune'
    FROM paused p CROSS JOIN users u WHERE u.username='appworker001';
    WITH accepted AS (
        INSERT INTO job_applications(job_id, provider_user_id, status)
        SELECT job, worker, 'accepted' FROM paused RETURNING id, job_id, provider_user_id
    )
    UPDATE jobs j SET status='accepted', assigned_provider_user_id=a.provider_user_id, accepted_application_id=a.id
    FROM accepted a WHERE j.id=a.job_id;

    INSERT INTO users(role, username) VALUES ('support', 'appreviewer');
    INSERT INTO media_assets(owner_user_id, profile_user_id, purpose, kind, bucket_name, object_key, content_type,
        file_size_bytes, checksum_sha256, completion_etag, screened_etag, screened_sha256, review_bucket,
        review_key, review_version, review_sha256, review_content_type, review_size_bytes, state)
    SELECT id, id, 'verification_document', 'image', 'source', id::text, 'image/png', 64, repeat('a',64),
        'tag', 'tag', repeat('a',64), 'private', 'review/'||id, 'first', repeat('b',64), 'image/jpeg', 32, 'approved'
    FROM users WHERE username LIKE 'appworker%' OR id IN (SELECT worker FROM paused);
    INSERT INTO verification_requests(user_id, document_type, document_media_ids, status, reviewer_user_id,
        reviewed_at, approved_evidence_sha256)
    SELECT m.owner_user_id, 'government_id', ARRAY[m.id], 'approved', reviewer.id, now(),
           CASE WHEN m.owner_user_id NOT IN (SELECT worker FROM paused) THEN
              encode(digest(jsonb_build_array(verification_document_proof(m))::text, 'sha256'), 'hex') END
    FROM media_assets m CROSS JOIN users reviewer
    WHERE reviewer.username='appreviewer' AND m.purpose='verification_document';
    DO $$
    BEGIN
        IF (SELECT count(*) FROM users WHERE username LIKE 'appworker%' AND worker_booking_eligible(id)) <> 101
           OR (SELECT count(*) FROM paused WHERE NOT worker_booking_eligible(worker)) <> 2 THEN
          RAISE EXCEPTION 'Applicant and paused worker eligibility did not match the fixture';
        END IF;
    END $$;
    COMMIT;
    """, **{platform: info["PW_APPLICANT_JOB"] for platform, info in owners.items()})
    with os.fdopen(os.open(args.account_file, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as out:
        json.dump(owners, out)
    print("Prepared 101 tied applications and one paused booking per platform. Credentials saved privately.")
