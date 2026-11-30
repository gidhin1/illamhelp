"""Exercise the directory schema and repository query on PostgreSQL."""

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MIGRATIONS = ROOT / "infra/db/migrations"
viewer = "00000000-0000-0000-0000-000000000001"
poster = "00000000-0000-0000-0000-000000000002"
worker = "00000000-0000-0000-0000-000000000003"
staff = "00000000-0000-0000-0000-000000000004"

seed = f"""
INSERT INTO users(id, username, role) VALUES
  ('{viewer}', 'homeowner', 'both'), ('{poster}', 'repair_buyer', 'seeker'),
  ('{worker}', 'local_worker', 'provider'), ('{staff}', 'directory_staff', 'admin');
INSERT INTO profiles(user_id, first_name, last_name, city, service_categories) VALUES
  ('{worker}', 'Asha', 'PrivateSurname', 'Pune', ARRAY['plumbing', 'Heating, ventilation']),
  ('{poster}', 'Local_Worker', NULL, 'Pune', ARRAY['painting']),
  ('{staff}', 'DirectoryStaff', NULL, 'Pune', ARRAY['plumbing']);
INSERT INTO jobs(seeker_user_id, category, title, description, location_text, visibility) VALUES
  ('{poster}', 'Plumbing', 'Repair a tap', 'Leaking tap', 'HiddenLocality', 'connections_only');
"""


def expect(label, term, handles, actor=viewer, limit=20, *, workers=False, area=""):
    # Run the same fresh-schema entry points as the authenticated directory.
    if workers:
        source = f"people_workers('{actor}', '{term}', '{area}', '', '2026-11-29')"
    else:
        source = f"people_lookup('{actor}', '{term}', '{area}')"
    sql = f"""SELECT v.username AS "userId" FROM {source} h JOIN people_visible('{actor}') v ON v.user_id=h.candidate ORDER BY h.priority,h.tie LIMIT {limit}"""
    expected = "ARRAY[" + ", ".join(map(repr, handles)) + "]::text[]"
    return f"""
DO $$ BEGIN
  IF ARRAY(SELECT hits."userId" FROM ({sql}) hits) IS DISTINCT FROM {expected} THEN
    RAISE EXCEPTION 'Directory contract failed: {label}';
  END IF;
END $$;
"""


sql = ["BEGIN;", (MIGRATIONS / "V0001__baseline.sql").read_text()]
sql.extend([
    seed,
    expect("restricted job locations never enter the directory", "hiddenlocality", []),
    expect("offered trade only", "plumbing", ["local_worker"], workers=True),
    expect("exact handle beats matching name", "local_worker", ["local_worker"], limit=1),
    expect("coarse profile locality", "plumbing", ["local_worker"], workers=True, area="pune"),
    expect("surname outside directory field policy", "privatesurname", []),
    expect("self excluded", "homeowner", []),
    expect("staff excluded", "directory_staff", []),
    expect("wildcard typed literally", "%", []),
    f"""
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM connection_search_documents WHERE user_id = '{worker}'
                   AND service_categories = ARRAY['plumbing', 'Heating, ventilation']) THEN
    RAISE EXCEPTION 'Stored directory facets incorrect in fresh schema';
  END IF;
END $$;
CREATE TEMP TABLE poster_projection AS SELECT xmin AS version FROM connection_search_documents WHERE user_id = '{poster}';
INSERT INTO jobs(seeker_user_id, category, title, description, location_text)
VALUES ('{poster}', 'Tiling', 'Fix tiles', 'Repair', 'PublicSite');
UPDATE jobs SET location_text = 'MovedSite' WHERE location_text = 'PublicSite';
DELETE FROM jobs WHERE location_text = 'MovedSite';
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_trigger WHERE tgrelid = 'jobs'::regclass AND tgname = 'trg_connection_search_jobs')
    OR EXISTS (SELECT FROM connection_search_documents d, poster_projection before
               WHERE d.user_id = '{poster}' AND d.xmin <> before.version) THEN
    RAISE EXCEPTION 'Job changes should not rebuild a directory entry';
  END IF;
END $$;
UPDATE profiles SET city = 'Nashik', service_categories = ARRAY['wiring'] WHERE user_id = '{worker}';
""",
    expect("old service removed", "plumbing", [], workers=True),
    expect("new service appears", "wiring", ["local_worker"], workers=True),
    expect("old area removed", "wiring", [], workers=True, area="pune"),
    expect("new area appears", "", ["local_worker"], workers=True, area="nashik"),
    f"""INSERT INTO connections(user_a_id, user_b_id, requested_by_user_id, status)
        VALUES ('{viewer}', '{worker}', '{viewer}', 'pending');""",
    expect("pending relationship suppressed for suggestions", "wiring", [], workers=True),
    expect("pending handle remains searchable", "local_worker", ["local_worker"], limit=1),
    f"UPDATE connections SET status = 'blocked', decided_at = now() WHERE user_a_id = '{viewer}';",
    expect("block hides exact handle", "local_worker", ["repair_buyer"]),
    expect("block hides reverse lookup", "homeowner", [], actor=worker),
    expect("unrelated viewer still finds worker", "wiring", ["local_worker"], actor=poster, workers=True),
    f"DELETE FROM profiles WHERE user_id = '{worker}';",
    expect("removed profile drops offered service", "wiring", [], actor=poster, workers=True),
    f"UPDATE users SET username = 'renamed_worker' WHERE id = '{worker}';",
    expect("renamed handle refreshed", "renamed_worker", ["renamed_worker"], actor=poster),
    f"DELETE FROM users WHERE id = '{worker}';",
    expect("deleted account removed", "renamed_worker", [], actor=poster),
    "ROLLBACK;",
])
subprocess.run([*(sys.argv[1:] or ["psql"]), "-X", "-v", "ON_ERROR_STOP=1"],
               input="\n".join(sql), text=True, check=True)
print("People search schema and repository contracts passed")
