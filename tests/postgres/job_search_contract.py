"""Run against an empty PostgreSQL database using psql (arguments follow the script)."""

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MIGRATIONS = ROOT / "infra/db/migrations"
REPOSITORY = ROOT / "api-java/src/main/java/com/illamhelp/api/jobs/JobRepository.java"
query = next(sql for sql in REPOSITORY.read_text().split('"""') if "WITH ranked_ids" in sql)
owner = "00000000-0000-0000-0000-000000000001"
viewer = "00000000-0000-0000-0000-000000000002"
member = "00000000-0000-0000-0000-000000000003"

fixture = f"""
INSERT INTO users(id, username, role) VALUES
  ('{owner}', 'owner', 'seeker'), ('{viewer}', 'viewer', 'both'), ('{member}', 'member', 'both');
INSERT INTO profiles(user_id, first_name) VALUES ('{owner}', 'Owner');
-- TC-REP-001-A. Neither a score nor a count is evidence of a published review.
DO $contract$
DECLARE
  score numeric;
  reviews integer;
BEGIN
  IF NOT EXISTS (SELECT FROM profiles WHERE user_id = '{owner}' AND rating_average IS NULL AND rating_count = 0) THEN
    RAISE EXCEPTION 'Profile did not start unrated';
  END IF;
  FOR score, reviews IN VALUES (5, 0), (NULL, 1), (4.5, 2), (0, 0), (NULL, -1) LOOP
    BEGIN
      UPDATE profiles SET rating_average = score, rating_count = reviews WHERE user_id = '{owner}';
      RAISE EXCEPTION 'Unproven rating accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
  END LOOP;
END $contract$;
INSERT INTO connections(user_a_id, user_b_id, requested_by_user_id, status, decided_at) VALUES ('{owner}', '{member}', '{owner}', 'accepted', now());
INSERT INTO jobs(seeker_user_id, category, title, description, location_text, location_label, location_latitude,
                 location_longitude, visibility, status, assigned_provider_user_id) VALUES
  ('{owner}', 'plumbing', 'Plumber', 'Repair a tap', 'HiddenWalk', ' Cochin ', 25.28, 51.53, 'public', 'posted', NULL),
  ('{owner}', 'plumbing', 'Plumber', 'Private job', 'HiddenWalk', 'Kochi', 9.93, 76.27, 'connections_only', 'posted', NULL),
  ('{owner}', 'electrical', 'വയറിംഗ്', 'Replace wiring', 'HiddenWalk', 'കൊച്ചി', NULL, NULL, 'public', 'posted', NULL),
  ('{owner}', 'plumbing', 'Old plumber job', 'Assigned work', 'HiddenWalk', 'Kochi', 9.93, 76.27,  'connections_only', 'posted', NULL);
INSERT INTO job_applications(id, job_id, provider_user_id, status)
SELECT '00000000-0000-0000-0000-000000000004', id, '{viewer}', 'accepted'
FROM jobs WHERE title = 'Old plumber job';
UPDATE jobs SET status = 'accepted', assigned_provider_user_id = '{viewer}',
  accepted_application_id = '00000000-0000-0000-0000-000000000004' WHERE title = 'Old plumber job';
"""

defaults = dict(preferredIds="NULL", onlyIndexCandidates="FALSE", userId=f"'{viewer}'", q="NULL", rankedQuery="NULL",
                category="NULL", locationText="NULL", minSeekerRating="NULL", statuses="'posted'",
                visibility="NULL", latitude="NULL", longitude="NULL", radiusKm="NULL", limit="50")


def check(label, expected, **overrides):
    params = defaults | overrides
    sql = re.sub(r"(?<!:):([A-Za-z][A-Za-z0-9]*)", lambda match: params[match[1]], query)
    return f"""
DO $contract$
BEGIN
  IF (SELECT count(*) FROM ({sql}) AS matches) <> {expected} THEN
    RAISE EXCEPTION 'Search fixture failed: {label}';
  END IF;
END $contract$;
"""


checks = [
    check("public filter only", 2),
    check("empty public index cannot hide a legitimate connection-only text match", 1, userId=f"'{owner}'",
          q="'%private job%'", rankedQuery="'private job'", preferredIds="ARRAY[]::text[]"),
    check("restricted index hint cannot authorize a card", 0, onlyIndexCandidates="TRUE",
          preferredIds="ARRAY(SELECT id::text FROM jobs WHERE visibility='connections_only')"),
    check("public inventory respects the candidate set", 1, onlyIndexCandidates="TRUE",
          preferredIds="ARRAY(SELECT id::text FROM jobs WHERE title='വയറിംഗ്')"),
    check("owner sees connection-only job", 3, userId=f"'{owner}'"),
    check("accepted connection sees connection-only job", 3, userId=f"'{member}'"),
    check("assigned member sees accepted job", 1, statuses="'accepted'"),
    check("connection-only filter excludes inaccessible jobs", 0, visibility="'connections_only'"),
    check("typo match", 1, q="'%plumbr%'", rankedQuery="'plumbr'"),
    check("Malayalam match", 1, q="'%വയറിംഗ്%'", rankedQuery="'വയറിംഗ്'"),
    check("category and location filters", 1, category="'%plumbing%'", locationText="'%kochi%'"),
    check("place alias filter", 2, locationText="'%cochin%'"),
    check("place alias keyword", 2, q="'%കൊച്ചി%'", rankedQuery="'കൊച്ചി'"),
    check("private address omitted from keyword matching", 0, q="'%hiddenwalk%'", rankedQuery="'hiddenwalk'"),
    check("private address omitted from typo matching", 0, q="'%hiddenwak%'", rankedQuery="'hiddenwak'"),
    check("private address omitted from place filter", 0, locationText="'%hidden%'"),
    check("unrated owner included at zero", 2, minSeekerRating="0"),
    check("unrated owner excluded for any positive minimum", 0, minSeekerRating="0.01"),
    check("unrated owner excluded at one", 0, minSeekerRating="1"),
    check("index hints cannot establish rating", 0, minSeekerRating="5", onlyIndexCandidates="TRUE",
          preferredIds="ARRAY(SELECT id::text FROM jobs)"),
    check("nearby radius", 2, latitude="9.93", longitude="76.27", radiusKm="5"),
    check("distant radius", 0, latitude="25.28", longitude="51.53", radiusKm="5"),
    check("result limit", 1, limit="1"),
]

# Test longitude separately from the north/south HTTP fixtures. At the equator,
# moving by distance / 6371 radians in longitude alone covers exactly that distance.
radius_fixture = f"""
INSERT INTO public_areas(canonical,label,latitude,longitude)
SELECT 'ring ' || km, 'Ring ' || km, 0, degrees(km::float8 / 6371)
FROM (VALUES (0.999999), (1), (1.000001), (99.999999), (100), (100.000001)) distances(km);
INSERT INTO discover_aliases SELECT 'area', canonical, canonical FROM public_areas WHERE canonical LIKE 'ring %';
INSERT INTO jobs (seeker_user_id, category, title, description, location_text, location_label)
SELECT '{owner}', 'radius-test', 'Boundary ' || label, 'Test geometry', 'Other district', label
FROM public_areas WHERE canonical LIKE 'ring %';
INSERT INTO jobs (seeker_user_id, category, title, description, location_text)
VALUES ('{owner}', 'radius-test', 'No coordinates', 'Test missing position', 'Kochi');
DO $contract$
BEGIN
  BEGIN
    UPDATE jobs SET location_latitude = 0 WHERE title = 'No coordinates';
    RAISE EXCEPTION 'Incomplete job coordinates accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $contract$;
"""
radius_checks = [
    check("one kilometre inclusive", 2, category="'radius-test'", latitude="0", longitude="0", radiusKm="1"),
    check("100 kilometres inclusive", 5, category="'radius-test'", latitude="0", longitude="0", radiusKm="100"),
    check("no radius keeps unknown coordinates", 7, category="'radius-test'"),
]

# Unfiltered recency is the comparison control for the old-job fixture.
recent_page = "SELECT title FROM jobs WHERE status='posted' AND visibility='public' ORDER BY created_at DESC, id DESC LIMIT 100"
discovery_fixture = f"""
INSERT INTO jobs (seeker_user_id, category, title, description, location_text, location_label, created_at)
VALUES ('{owner}', 'drain-repair', 'Pune pipe repair', 'Leaking pipe', 'Private street', 'Poona', '2020-01-01');
INSERT INTO jobs (seeker_user_id, category, title, description, location_text, created_at)
SELECT '{owner}', 'gardening', 'Garden ' || n, 'Trim hedge', 'Jaipur', '2025-01-01'
FROM generate_series(1, 101) n;
INSERT INTO users(id, username, role)
VALUES ('00000000-0000-0000-0000-000000000010', 'drain_worker', 'provider');
INSERT INTO profiles(user_id, first_name, service_categories)
VALUES ('00000000-0000-0000-0000-000000000010', 'Asha', ARRAY['drain-repair']),
       ('{member}', 'Asha', ARRAY['painting']);
INSERT INTO jobs(seeker_user_id, category, title, description, location_text, visibility)
VALUES ('{owner}', 'wiring', 'Restricted repair', 'Fix wiring', 'PrivateLocality', 'connections_only');
INSERT INTO connections(user_a_id, user_b_id, requested_by_user_id, status, decided_at)
VALUES ('{owner}', '00000000-0000-0000-0000-000000000010', '{owner}', 'blocked', now());
DO $$ BEGIN
  IF EXISTS (SELECT FROM ({recent_page}) first_page WHERE title = 'Pune pipe repair') THEN
    RAISE EXCEPTION 'The old posting unexpectedly appeared in the chronological first page';
  END IF;
END $$;
""" + check("target reachable by eligible scoped search", 1, category="'%drain-repair%'", locationText="'%pune%'")

baseline = (MIGRATIONS / "V0001__baseline.sql").read_text()
media_repository = REPOSITORY.parent.parent / "media/MediaAssetRepository.java"
claim = next(sql for sql in media_repository.read_text().split('"""') if "WITH candidate AS" in sql)
lease_fixture = f"""
INSERT INTO media_assets(owner_user_id, profile_user_id, purpose, kind, bucket_name, object_key,
                         content_type, file_size_bytes, checksum_sha256)
VALUES ('{owner}', '{owner}', 'profile', 'image', 'quarantine', 'photo', 'image/jpeg', 1, 'test');
INSERT INTO moderation_jobs(media_asset_id, stage)
SELECT id, 'ai_review' FROM media_assets;
CREATE TEMP TABLE incomplete_claim AS {claim};
UPDATE media_assets SET state = 'scanning';
CREATE TEMP TABLE first_claim AS {claim};
UPDATE moderation_jobs SET screening_lease_until = now() - interval '1 second';
CREATE TEMP TABLE reclaimed AS {claim};
DO $contract$
BEGIN
  IF EXISTS (SELECT 1 FROM incomplete_claim) OR (SELECT count(*) FROM first_claim) <> 1
    OR (SELECT count(*) FROM reclaimed) <> 1
    OR (SELECT attempts FROM reclaimed) <> 2
    OR (SELECT "leaseToken" FROM reclaimed) = (SELECT "leaseToken" FROM first_claim) THEN
    RAISE EXCEPTION 'Expired screening lease was not reclaimed';
  END IF;
END $contract$;
"""
media_source = media_repository.read_text()
eligible = re.search(r'String APPEAL_ELIGIBLE = """(.*?)"""', media_source, re.S)[1]
appeal_parts = re.search(r'("""\s*WITH appealed AS .*?)int enqueueOwnerAppeal', media_source, re.S)[1].split('"""')
appeal = appeal_parts[1] + eligible + appeal_parts[3]
appeal = appeal.replace(":mediaId", "(SELECT id::text FROM media_assets WHERE object_key = 'photo')")
proof = re.search(r'String REVIEW_PROOF = """(.*?)"""', media_source, re.S)[1]
bound_sql = media_source.replace('""" + REVIEW_PROOF + """', proof)
resolve = next(sql for sql in bound_sql.split('"""') if "WITH changed AS" in sql
               and "'appeal_pending'::media_state" in sql)
resolve = resolve.replace(":proof", "(SELECT proof FROM preview_proof)")
resolve = (resolve.replace(":mediaId", "(SELECT id::text FROM media_assets WHERE object_key = 'photo')")
           .replace(":state", "'rejected'").replace(":reasonCode", "'policy_unrelated_media'"))
appeal_fixture = f"""
UPDATE media_assets SET state = 'rejected',
  moderation_reason_codes = ARRAY['technical_photo_format_mismatch'];
UPDATE moderation_jobs SET status = 'rejected', reason_code = 'technical_photo_format_mismatch';
{appeal.replace(":userId", repr(owner))};
DO $contract$
BEGIN
  IF (SELECT state FROM media_assets) <> 'rejected' OR
      EXISTS (SELECT 1 FROM moderation_jobs WHERE stage = 'human_review') THEN
    RAISE EXCEPTION 'An unscreened upload entered human review';
  END IF;
END $contract$;
UPDATE media_assets SET checksum_sha256 = repeat('a', 64), completion_etag = 'source',
  screened_sha256 = repeat('a', 64), screened_etag = 'source', review_bucket = 'approved',
  review_key = 'review/photo', review_version = 'pinned', review_sha256 = repeat('b', 64),
  review_content_type = 'image/jpeg', review_size_bytes = 128;
{appeal.replace(":userId", repr(viewer))};
DO $contract$
BEGIN
  IF (SELECT state FROM media_assets) <> 'rejected' OR
      EXISTS (SELECT 1 FROM moderation_jobs WHERE stage = 'human_review') THEN
    RAISE EXCEPTION 'Non-owner was able to request an appeal';
  END IF;
END $contract$;
UPDATE media_assets SET purpose = 'verification_document';
{appeal.replace(":userId", repr(owner))};
UPDATE media_assets SET purpose = 'profile', moderation_reason_codes = ARRAY['malware_detected'];
UPDATE moderation_jobs SET reason_code = 'malware_detected';
{appeal.replace(":userId", repr(owner))};
DO $contract$
BEGIN
  IF EXISTS (SELECT 1 FROM moderation_jobs WHERE stage = 'human_review') THEN
    RAISE EXCEPTION 'Verification or malware was allowed into the appeal queue';
  END IF;
END $contract$;
UPDATE media_assets SET moderation_reason_codes = ARRAY['technical_photo_format_mismatch'];
UPDATE moderation_jobs SET reason_code = 'technical_photo_format_mismatch';
{appeal.replace(":userId", repr(owner))};
{appeal.replace(":userId", repr(owner))};
DO $contract$
BEGIN
  IF (SELECT state FROM media_assets) <> 'appeal_pending' OR
      (SELECT count(*) FROM moderation_jobs WHERE stage = 'human_review'
        AND details->>'source' = 'owner_appeal' AND status = 'pending') <> 1 THEN
    RAISE EXCEPTION 'Owner retries did not leave exactly one pending appeal';
  END IF;
END $contract$;
CREATE TEMP TABLE preview_proof AS SELECT {proof} AS proof FROM media_assets ma WHERE object_key = 'photo';
UPDATE media_assets SET review_version='replacement';
CREATE TEMP TABLE changed_copy AS {resolve};
DO $contract$
BEGIN
  IF EXISTS (SELECT 1 FROM changed_copy) THEN RAISE EXCEPTION 'Replaced copy was accepted'; END IF;
END $contract$;
UPDATE media_assets SET review_version='pinned';
CREATE TEMP TABLE resolved_appeal AS {resolve};
DO $contract$
BEGIN
  IF (SELECT state FROM resolved_appeal) <> 'rejected' OR NOT EXISTS (SELECT 1 FROM resolved_appeal) THEN
    RAISE EXCEPTION 'Admin review did not resolve the appeal';
  END IF;
END $contract$;
UPDATE moderation_jobs SET status = 'rejected' WHERE stage = 'human_review';
{appeal.replace(":userId", repr(owner))};
DO $contract$
BEGIN
  IF (SELECT count(*) FROM moderation_jobs WHERE stage = 'human_review') <> 1 THEN
    RAISE EXCEPTION 'A resolved appeal could be reopened';
  END IF;
END $contract$;
"""
subprocess.run(
    [*(sys.argv[1:] or ["psql"]), "-X", "-v", "ON_ERROR_STOP=1"],
    input="BEGIN;\n" + baseline + fixture + "\n".join(checks) + radius_fixture + "\n".join(radius_checks)
    + discovery_fixture + lease_fixture + appeal_fixture + "ROLLBACK;\n",
    text=True,
    check=True,
)
print(f"{len(checks) + len(radius_checks)} PostgreSQL search fixtures plus screening lease recovery and appeal checks passed")
