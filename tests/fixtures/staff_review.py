"""Provision SCR-042 before launching the app or Playwright.

Run inside scripts/with-media-storage-fixture.sh with STAFF_FIXTURE_DB_CONTAINER
set to the disposable PostgreSQL container. The wrapper must have created only
the two temporary staff identities and their grants in staff_review_fixture.
"""
import base64
import hashlib
import json
import os
import re
import subprocess
from uuid import UUID


# Synthetic 96 x 72 solid teal JPEG. Only quarantined uploads have the comment.
REVIEW = base64.b64decode(
    "/9j/4AAQSkZJRgABAgAAAQABAAD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJ"
    "CQoKCgwMCwsODg4RERT/xABNAAEBAAAAAAAAAAAAAAAAAAAABgEBAQEAAAAAAAAAAAAAAAAAAAUHEAEAAAAAAAAAAAAAAAAAAAAAEQEA"
    "AAAAAAAAAAAAAAAAAAAA/8AAEQgASABgAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AmQFVn4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
    "AAAAAAAAAAAAAAAAAAAAAD/9k="
)
COMMENT = b"synthetic quarantine only"
SOURCE = REVIEW[:20] + b"\xff\xfe" + (len(COMMENT) + 2).to_bytes(2, "big") + COMMENT + REVIEW[20:]


def sql(container, statement, **variables):
    command = ["docker", "exec", "-i", container, "psql", "-XAtq", "-U", "postgres", "-d",
               "staff_review_fixture", "-v", "ON_ERROR_STOP=1"]
    for name, value in variables.items():
        command.extend(["-v", f"{name}={value}"])
    return subprocess.check_output(command, input=statement, text=True).strip()


def upload(store, target, content):
    sha = hashlib.sha256(content).hexdigest()
    result = subprocess.check_output([
        "docker", "exec", "-i", store, "sh", "-ec",
        'umask 077; cat > /tmp/fixture.jpg; '
        'mc cp --attr "Content-Type=image/jpeg;X-Amz-Meta-Checksum-Sha256=$1" '
        '/tmp/fixture.jpg "local/$2" >/dev/null; mc stat --json "local/$2"',
        "fixture", sha, target,
    ], input=content)
    info = json.loads(result)
    if (info["metadata"]["Content-Type"] != "image/jpeg" or info["size"] != len(content)
            or info["metadata"]["X-Amz-Meta-Checksum-Sha256"] != sha):
        raise ValueError("Fixture objects must retain their checksum, size and content type")
    return info


def fixture_id(group, number):
    return f"f0000{group}-0000-4000-8000-{number:012}"


def staff_identities():
    identities = {}
    for role in ("admin", "supervisor"):
        prefix = "E2E_" + role.upper()
        username = os.environ.get(prefix + "_USERNAME", "")
        user_id = os.environ.get(prefix + "_USER_ID", "")
        if not re.fullmatch(r"ops_" + role + "_[a-f0-9]{16}", username) or str(UUID(user_id)) != user_id:
            raise ValueError("Use the generated staff identities from run-with-e2e-admin-env.sh")
        identities[role + "_name"] = username
        identities[role + "_id"] = user_id
    if identities["admin_id"] == identities["supervisor_id"]:
        raise ValueError("Use two different staff identities")
    return identities


STAFF_CHECK = """
SELECT (SELECT count(*) FROM users) = 2
   AND (SELECT count(*) FROM staff_review_grants) = 4
   AND EXISTS (SELECT FROM users WHERE id=:'admin_id' AND username=:'admin_name' AND role='admin')
   AND EXISTS (SELECT FROM users WHERE id=:'supervisor_id' AND username=:'supervisor_name' AND role='admin')
   AND (SELECT count(*) FROM staff_review_grants
          WHERE user_id=:'admin_id' AND duty IN ('moderation','verification','badge')) = 3
   AND EXISTS (SELECT FROM staff_review_grants WHERE user_id=:'supervisor_id' AND duty='assignment');
"""


def provision():
    db = os.environ["STAFF_FIXTURE_DB_CONTAINER"]
    store = os.environ["P12_STORE"]
    if not re.fullmatch("[a-f0-9]{64}", store) or os.environ.get("MEDIA_ACCESS_KEY") != "fixture-media":
        raise ValueError("Use scripts/with-media-storage-fixture.sh")
    identities = staff_identities()
    if not re.fullmatch("[a-zA-Z0-9][a-zA-Z0-9_.-]*", db) or sql(db, STAFF_CHECK, **identities) != "t":
        raise ValueError("Expected only the two generated staff accounts and their exact review grants")
    versions = {}
    for group, number, bucket in [(200, 106, "approved"), (500, 1, "private")]:
        key = f"{fixture_id(100, number)}/{fixture_id(group, number)}"
        source = upload(store, f"illamhelp-quarantine/{key}", SOURCE)
        copy = upload(store, f"illamhelp-{bucket}/review/{fixture_id(group, number)}", REVIEW)
        versions[bucket + "_version"] = copy["versionID"]
        versions[bucket + "_etag"] = source["etag"]
    sql(db, SEED, source_hash=hashlib.sha256(SOURCE).hexdigest(), source_size=len(SOURCE),
        review_hash=hashlib.sha256(REVIEW).hexdigest(), review_size=len(REVIEW), **versions, **identities)
    print("Provisioned 108 uploads, 102 verification requests and 101 entries per staffqa000 history.")


SEED = """
BEGIN;
LOCK TABLE users, staff_review_grants IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE verified_staff (matches boolean NOT NULL CHECK (matches));
INSERT INTO verified_staff
""" + STAFF_CHECK + """
CREATE FUNCTION pg_temp.fixture_id(int, int) RETURNS uuid LANGUAGE sql AS $$
  SELECT ('f0000'||$1||'-0000-4000-8000-'||lpad($2::text,12,'0'))::uuid
$$;
CREATE TEMP TABLE members AS
SELECT n, pg_temp.fixture_id(100, n) AS member, lpad(n::text,3,'0') AS label,
       now() - interval '1 hour' +
       CASE n WHEN 1 THEN -interval '1 minute' WHEN 106 THEN interval '1 minute'
            ELSE interval '0' END AS stamp
FROM generate_series(0,106) n;
INSERT INTO users (id, role, username)
SELECT member, 'both', 'staffqa'||label FROM members;
INSERT INTO users (id, role, username) VALUES (pg_temp.fixture_id(100,107), 'both', 'staffqa'||repeat('x',57));
INSERT INTO profiles (user_id, first_name, last_name, city)
SELECT member, 'Staff QA', label, 'Pune' FROM members;
INSERT INTO jobs (id, seeker_user_id, category, title, description, location_text)
SELECT pg_temp.fixture_id(900,n), member, 'Plumbing', 'Repair tap '||label, 'Replace fitting', 'Pune'
FROM members WHERE n > 0 AND n % 2 = 0;

-- Only the newest job photo and the oldest document have complete, pinned evidence.
-- Other items deliberately lack a safe copy so a reviewer cannot open their original.
INSERT INTO media_assets (id, owner_user_id, profile_user_id, job_id, purpose, kind, bucket_name,
                          object_key, content_type, file_size_bytes, checksum_sha256, state, created_at)
SELECT pg_temp.fixture_id(200,n), member, CASE WHEN n%2=1 THEN member END,
       CASE WHEN n%2=0 THEN pg_temp.fixture_id(900,n) END,
       (CASE WHEN n%2=0 THEN 'job' ELSE 'profile' END)::media_purpose, 'image', 'illamhelp-quarantine',
       member||'/'||pg_temp.fixture_id(200,n), 'image/jpeg', :source_size, :'source_hash',
       'human_review_pending', stamp
FROM members WHERE n>0;
-- Processed records keep the dashboard totals distinct from its pending queue.
INSERT INTO media_assets (id, owner_user_id, profile_user_id, purpose, kind, bucket_name,
                          object_key, content_type, file_size_bytes, checksum_sha256, state, created_at)
SELECT pg_temp.fixture_id(201,n), member, member, 'profile', 'image', 'illamhelp-quarantine',
       member||'/'||pg_temp.fixture_id(201,n), 'image/jpeg', :source_size, :'source_hash',
       (CASE WHEN n=103 THEN 'approved' ELSE 'rejected' END)::media_state, stamp
FROM members WHERE n IN (103,104);
INSERT INTO moderation_jobs (id, media_asset_id, stage, status, created_at, completed_at)
SELECT pg_temp.fixture_id(301,n), pg_temp.fixture_id(201,n), 'human_review',
       (CASE WHEN n=103 THEN 'approved' ELSE 'rejected' END)::moderation_status, stamp, now()
FROM members WHERE n IN (103,104);
INSERT INTO media_assets (id, owner_user_id, profile_user_id, purpose, kind, bucket_name,
                          object_key, content_type, file_size_bytes, checksum_sha256, state, created_at)
SELECT pg_temp.fixture_id(500,n), member, member, 'verification_document', 'image', 'illamhelp-quarantine',
       member||'/'||pg_temp.fixture_id(500,n), 'image/jpeg', :source_size, :'source_hash',
       (CASE WHEN n=1 THEN 'approved' WHEN n=2 THEN 'rejected' ELSE 'scanning' END)::media_state, stamp
FROM members WHERE n BETWEEN 1 AND 102;
UPDATE media_assets a SET completion_etag=f.etag, screened_etag=f.etag, screened_sha256=a.checksum_sha256,
    review_bucket=f.bucket, review_key='review/'||a.id, review_version=f.version, review_sha256=:'review_hash',
    review_content_type='image/jpeg', review_size_bytes=:review_size
FROM (VALUES (pg_temp.fixture_id(200,106), :'approved_etag', 'illamhelp-approved', :'approved_version'),
             (pg_temp.fixture_id(500,1), :'private_etag', 'illamhelp-private', :'private_version'))
     f(id,etag,bucket,version) WHERE a.id=f.id;
INSERT INTO moderation_jobs (id, media_asset_id, stage, status, created_at)
SELECT pg_temp.fixture_id(300,n), pg_temp.fixture_id(200,n), 'human_review', 'pending', stamp
FROM members WHERE n>0;
INSERT INTO verification_requests (id, user_id, document_media_ids, document_type, status, created_at, assigned_verifier_user_id)
SELECT pg_temp.fixture_id(400,n), member, ARRAY[pg_temp.fixture_id(500,n)],
       CASE WHEN n=102 THEN 'utility_bill' ELSE 'passport' END,
       (CASE WHEN n=102 THEN 'under_review' ELSE 'pending' END)::verification_status, stamp, :'admin_id'
FROM members WHERE n BETWEEN 1 AND 102;

INSERT INTO connections (id,user_a_id,user_b_id,requested_by_user_id,status,decided_at)
SELECT pg_temp.fixture_id(901,n), pg_temp.fixture_id(100,0), member, member, 'accepted', stamp
FROM members WHERE n BETWEEN 1 AND 101;
INSERT INTO pii_access_requests (id, requester_user_id, owner_user_id, connection_id, requested_fields,
                                 purpose, status, created_at, resolved_at)
SELECT pg_temp.fixture_id(600,n), member, pg_temp.fixture_id(100,0), pg_temp.fixture_id(901,n), ARRAY['phone'],
       'Confirm appointment '||label, 'approved', stamp, stamp
FROM members WHERE n BETWEEN 1 AND 101;
INSERT INTO pii_consent_grants (id, access_request_id, owner_user_id, grantee_user_id,
                                connection_id, granted_fields, purpose, granted_at, expires_at)
SELECT pg_temp.fixture_id(700,n), pg_temp.fixture_id(600,n), pg_temp.fixture_id(100,0), member,
       pg_temp.fixture_id(901,n), ARRAY['phone'], 'Confirm appointment '||label, stamp,
       CASE WHEN n=1 THEN stamp + interval '15 minutes' END
FROM members WHERE n BETWEEN 1 AND 101;
UPDATE pii_consent_grants
SET status = 'revoked', revoked_at = granted_at + interval '1 minute', revoke_reason = 'Private fixture reason'
WHERE id = pg_temp.fixture_id(700,101);
INSERT INTO audit_events (id, actor_user_id, target_user_id, event_type, purpose, metadata, created_at)
SELECT pg_temp.fixture_id(800,n), pg_temp.fixture_id(100,0), member, 'consent_grant_created',
       'Confirm appointment '||label, jsonb_build_object('note','Private fixture note','verified',true), stamp
FROM members WHERE n BETWEEN 1 AND 101;
COMMIT;
"""

if __name__ == "__main__":
    provision()
