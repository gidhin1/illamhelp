"""Measure the repository's point lookup on a fresh local PostgreSQL job_detail_profile database.

Example: python3 tests/postgres/profile_job_detail.py docker exec -i CONTAINER psql -U postgres -d job_detail_profile
"""

import json
import re
import statistics
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PSQL = [*(sys.argv[1:] or ["psql"]), "-XAtq", "-v", "ON_ERROR_STOP=1"]
POSTER = "10000000-0000-0000-0000-000000000001"
VIEWER = "20000000-0000-0000-0000-000000000002"
TARGET = "30000000-0000-0000-0000-000000000003"


def main():
    check = subprocess.check_output([*PSQL, "-c", """SELECT current_database() = 'job_detail_profile'
        AND to_regclass('public.jobs') IS NULL"""], text=True).strip()
    if check != "t":
        raise SystemExit("Use a fresh disposable job_detail_profile database.")
    repository = (ROOT / "api-java/src/main/java/com/illamhelp/api/jobs/JobRepository.java").read_text()
    projection = re.search(r'String VISIBLE_JOB_SELECT = """(.*?)"""', repository, re.S)[1]
    condition = re.search(r'@Query\(value = VISIBLE_JOB_SELECT \+ "([^"]+)", nativeQuery = true\)\s*'
                          r'Map<String, Object> findVisibleJob', repository)[1]
    lookup = (projection + condition).replace(":userId", repr(VIEWER)).replace(":jobId", repr(TARGET)).replace(":windowMinutes", "30")
    sql = ["BEGIN;", *(p.read_text() for p in sorted((ROOT / "infra/db/migrations").glob("V*.sql"))),
           f"""INSERT INTO users(id, username, role) VALUES
               ('{POSTER}', 'profile_poster', 'both'), ('{VIEWER}', 'profile_worker', 'both');
               INSERT INTO connections(user_a_id, user_b_id, requested_by_user_id, status, decided_at)
               VALUES ('{POSTER}', '{VIEWER}', '{POSTER}', 'accepted', now());
               INSERT INTO jobs(id, seeker_user_id, category, title, description, location_text, visibility, created_at)
               VALUES ('{TARGET}', '{POSTER}', 'Plumbing', 'Target', 'Repair pipe', 'Pune', 'connections_only', '2020-01-01');"""]
    previous = 1
    for size in (1000, 100000):
        sql.append(f"""INSERT INTO jobs(id, seeker_user_id, category, title, description, location_text, created_at)
            SELECT md5(n::text)::uuid, '{POSTER}', 'Gardening', 'Garden ' || n, 'Trim hedge', 'Jaipur', '2025-01-01'
            FROM generate_series({previous + 1}, {size}) n;
            ANALYZE jobs; ANALYZE users; ANALYZE connections;""")
        sql.append(f"\\echo sample-{size}")
        sql.extend(["EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + lookup + ";"] * 11)
        previous = size
    sql.append("ROLLBACK;")
    output = subprocess.check_output(PSQL, input="\n".join(sql), text=True)
    for sample in output.split("sample-")[1:]:
        size, data = sample.split("\n", 1)
        runs = []
        decoder = json.JSONDecoder()
        while data.strip():
            plan, end = decoder.raw_decode(data.lstrip())
            runs.append(plan[0])
            data = data.lstrip()[end:]
        if len(runs) != 11 or any(p["Plan"]["Actual Rows"] != 1 for p in runs):
            raise RuntimeError("The eligible target must be returned on every run.")
        indexes = sorted({name for p in runs for name in re.findall(r'"Index Name": "([^"]+)"', json.dumps(p))})
        print(json.dumps({
            "jobs": int(size), "first_execution_ms": runs[0]["Execution Time"],
            "warm_median_ms": statistics.median(p["Execution Time"] for p in runs[1:]),
            "max_shared_blocks": max(p["Plan"]["Shared Hit Blocks"] + p["Plan"]["Shared Read Blocks"] for p in runs),
            "indexes": indexes,
        }))


if __name__ == "__main__":
    main()
