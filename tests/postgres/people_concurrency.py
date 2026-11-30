"""Run with psql arguments pointing to a fresh disposable database named people_concurrency."""

import json
import subprocess
import sys
import time
from pathlib import Path

MIGRATIONS = Path(__file__).resolve().parents[2] / "infra/db/migrations"
PSQL = [*(sys.argv[1:] or ["psql"]), "-XAtq", "-v", "ON_ERROR_STOP=1"]
MEMBERS = 25_000


def run(statement, *, timeout=120):
    return subprocess.run(PSQL, input=statement, capture_output=True, text=True, check=True, timeout=timeout)


def seed(label, statement):
    started = time.monotonic()
    print(f"Seeding {MEMBERS} {label}...", flush=True)
    run(statement, timeout=300)
    print(f"Seeded {label} in {time.monotonic() - started:.1f}s", flush=True)


def value(statement):
    return run(statement).stdout.strip()


def hold(statement):
    """Keep a writer transaction open and wait for PostgreSQL to acknowledge its update."""
    process = subprocess.Popen(PSQL, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    process.stdin.write("BEGIN;\n" + statement + "\n\\echo locked\n")
    process.stdin.flush()
    if process.stdout.readline().strip() != "locked":
        process.communicate(timeout=10)
        raise RuntimeError("Writer failed to acquire its lock")
    return process


def release(process):
    process.communicate("COMMIT;\n", timeout=15)
    if process.returncode:
        raise RuntimeError("Writer failed to commit")


def overlapping_edits(first, second):
    writer = hold(first)
    waiter = subprocess.Popen([*PSQL, "-c", "SET application_name='directory_race'; " + second])
    try:
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if value("""SELECT EXISTS (SELECT FROM pg_stat_activity WHERE application_name='directory_race'
                        AND cardinality(pg_blocking_pids(pid)) > 0)""") == "t":
                break
            time.sleep(0.05)
        else:
            raise RuntimeError("Could not establish overlap between edits")
    finally:
        release(writer)
        if waiter.wait(timeout=15):
            raise RuntimeError("Overlapping edit failed")


def main():
    if value("SELECT current_database() = 'people_concurrency' AND to_regclass('public.users') IS NULL") != "t":
        raise SystemExit("Use a fresh disposable people_concurrency database.")
    run((MIGRATIONS / "V0001__baseline.sql").read_text())
    seed("users", f"""
        INSERT INTO users(id, username, role)
        SELECT md5(i::text)::uuid, 'worker_' || i, 'both' FROM generate_series(1, {MEMBERS}) i;
    """)
    seed("profiles", """
        INSERT INTO profiles(user_id, first_name, city, service_categories)
        SELECT id, 'Asha', 'Pune', ARRAY['plumbing'] FROM users;
    """)
    seed("restricted jobs", """
        INSERT INTO jobs(seeker_user_id, category, title, description, location_text, visibility)
        SELECT id, 'painting', 'Paint wall', 'Repair', 'PrivateSite', 'connections_only' FROM users;
    """)
    assert value("""SELECT count(*) FROM people_worker_postings WHERE term='privatesite' OR place='privatesite'""") == "0"
    actor = "md5('1')::uuid"
    run("ANALYZE")
    def workers(day):
        return f"people_workers({actor},'plumbing','pune','','{day}')"

    today = workers("2026-11-29")
    tomorrow = workers("2026-11-30")
    assert value(f"SELECT count(DISTINCT candidate) FROM {today}") == "120"
    assert value(f"SELECT count(*) FROM (SELECT candidate FROM {tomorrow} EXCEPT SELECT candidate FROM {today}) delta") != "0"
    assert value(f"SELECT count(*) FROM people_lookup({actor},'asha','pune')") == "120"
    for label, source in [("worker", today), ("name", f"people_lookup({actor},'asha','pune')")]:
        # Include public card hydration as in the HTTP entry point. Never time the fixture build.
        plan = json.loads(value(f"""EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
            SELECT v.username,v.action FROM {source} h
            CROSS JOIN LATERAL (SELECT * FROM people_visible({actor}) v WHERE v.user_id=h.candidate LIMIT 1) v
            ORDER BY h.priority,h.tie LIMIT 21"""))[0]
        print(f"{label}: {plan['Execution Time']:.1f} ms for {plan['Plan']['Actual Rows']} rows on {MEMBERS} profiles")
    for name_first in (True, False):
        name = "name_first" if name_first else "name_second"
        city = "Delhi" if name_first else "Mumbai"
        rename = f"UPDATE users SET username='{name}' WHERE id={actor};"
        relocate = f"UPDATE profiles SET city='{city}' WHERE user_id={actor};"
        if name_first:
            overlapping_edits(rename, relocate)
        else:
            overlapping_edits(relocate, rename)
        assert value(f"""SELECT location_label='{city}' AND username='{name}' AND EXISTS (
                          SELECT FROM people_worker_postings WHERE user_id={actor} AND term='plumbing' AND place=lower('{city}'))
                         FROM people_public_members WHERE user_id={actor}""") == "t"
    print("Both edit orders retained the latest handle and locality.")


if __name__ == "__main__":
    main()
