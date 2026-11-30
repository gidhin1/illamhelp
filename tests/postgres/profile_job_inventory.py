"""Profile the Discover SQL on an empty database inside a rolled-back transaction.

Usage: python3 tests/postgres/profile_job_inventory.py docker exec -i CONTAINER psql -U postgres -d postgres
"""

import json
import re
import statistics
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[2]
source = (root / "api-java/src/main/java/com/illamhelp/api/jobs/JobLists.java").read_text()
columns = re.search(r'String CARD_COLUMNS = """(.*?)"""', source, re.S)[1]
scope = re.search(r'String DISCOVER_ELIGIBILITY = """(.*?)"""', source, re.S)[1]
# Historical scoped-page comparator. The P06 PostgreSQL tests EXPLAIN the live source statements.
query = ("SELECT " + columns + " FROM jobs j " + scope + " AND j.discover_trade = :category AND j.discover_area = :area"
         + " ORDER BY j.created_at DESC, j.id DESC LIMIT 26")
poster = "'10000000-0000-0000-0000-000000000001'"
viewer = "'20000000-0000-0000-0000-000000000002'"
query = query.replace(":actor", viewer).replace(":category", "'plumbing'").replace(":area", "'pune'")

sql = ["BEGIN;", (root / "infra/db/migrations/V0001__baseline.sql").read_text(), f"""
    INSERT INTO users(id,username,role) VALUES ({poster},'poster','both'),({viewer},'worker','both');
    INSERT INTO jobs(seeker_user_id,title,category,description,location_text,location_label,created_at)
    SELECT {poster}, 'Pipe '||n, 'Plumbing','Repair','A precise address','Pune','2020-01-01'
    FROM generate_series(1,30) n;
    """]
previous = 30
for size in [1000,100000]:
    sql.append(f"""INSERT INTO jobs(seeker_user_id,title,category,description,location_text,location_label)
        SELECT {poster}, 'Garden '||n,'Gardening','Trim hedge','Another address','Jaipur'
        FROM generate_series({previous+1},{size}) n;
        ANALYZE jobs; ANALYZE users; ANALYZE job_applications; ANALYZE connections;""")
    sql.append(f"\\echo sample-{size}")
    sql.extend(["EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + query + ";"] * 11)
    previous = size
sql.append("ROLLBACK;")
out = subprocess.check_output([*(sys.argv[1:] or ["psql"]), "-XAtq", "-v", "ON_ERROR_STOP=1"],
                              input="\n".join(sql), text=True)
for sample in out.split("sample-")[1:]:
    size, data = sample.split("\n",1)
    runs = []
    while data.strip():
        plan, end = json.JSONDecoder().raw_decode(data.lstrip())
        runs.append(plan[0])
        data = data.lstrip()[end:]
    assert len(runs) == 11 and all(run["Plan"]["Actual Rows"] == 26 for run in runs)
    print(json.dumps({"total_jobs": int(size), "first_ms": runs[0]["Execution Time"],
                      "warm_median_ms": statistics.median(run["Execution Time"] for run in runs[1:]),
                      "max_shared_blocks": max(run["Plan"]["Shared Hit Blocks"] + run["Plan"]["Shared Read Blocks"] for run in runs),
                      "indexes": sorted(set(re.findall(r'"Index Name": "([^"]+)"', json.dumps(runs))))}))
