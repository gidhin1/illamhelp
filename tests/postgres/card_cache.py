"""Run only via scripts/with-workspace-fixtures.sh. Measure shared buffers, never host caches."""
import json
import os
from pathlib import Path
import re
import subprocess

from card_growth import LISTS, MARKETS, scenario, summarize

ROOT = Path(__file__).resolve().parents[2]
VIEWER = "00000000-0000-0000-0000-000000000001"


def workspace():
    container = os.getenv("P13_DB", "")
    if not re.fullmatch("[a-f0-9]{64}", container) or not os.getenv("DOCKER_HOST", "unix://").startswith("unix://"):
        raise ValueError("Use the disposable local workspace fixture.")

    def docker(*args):
        return subprocess.check_output(["docker", *args], timeout=10, text=True).strip()

    if not docker("context", "inspect", "--format", "{{(index .Endpoints \"docker\").Host}}").startswith("unix://"):
        raise ValueError("Select a local Docker context.")
    shape = '{{.Id}} {{.State.Running}} {{.HostConfig.AutoRemove}} {{index .Config.Labels "illamhelp.fixture"}}'
    if (docker("inspect", "--type", "container", "--format", shape, container)
            != container + " true true workspace-postgres" or
            docker("port", container, "5432/tcp") != "127.0.0.1:" + os.getenv("PEOPLE_TEST_DB_PORT", "")):
        raise ValueError("Expected the PostgreSQL container created by the workspace fixture.")
    return container


def measure(execute):
    # Create private databases only in this throwaway container. No connections to
    # the template remain open during the copy. Never flush a shared or host cache.
    execute("postgres", "CREATE DATABASE card_seed;\nCREATE EXTENSION pg_buffercache;")
    baseline = (ROOT / "infra/db/migrations/V0001__baseline.sql").read_text()
    seed = (ROOT / "api-java/src/test/resources/card-growth.sql").read_text()
    execute("card_seed", baseline + f"""
        INSERT INTO users(id,username,role) VALUES ('{VIEWER}', 'qa0000000000', 'both');
        INSERT INTO profiles(user_id, first_name) VALUES ('{VIEWER}', 'Viewer');
    """)
    for size, start in [(100, 1), (1000, 101)]:
        execute("card_seed", seed, cohort="", start_at=start, total=size)
        counts = execute("card_seed", """
            SELECT (SELECT count(*) FROM jobs),
                   (SELECT count(*) FROM profiles p JOIN users u ON u.id=p.user_id
                     WHERE u.username ~ '^cardworker[0-9]{4}$'),
                   (SELECT count(*) FROM jobs WHERE location_label='Pune'),
                   (SELECT count(*) FROM profiles WHERE city='Pune');
        """)
        if counts.strip() != f"{size}|{size}|36|36":
            raise ValueError("Unexpected inventory before copying the database.")
        for trade, count in MARKETS:
            for listing in LISTS:
                database = f"cards_{listing}_{size}_{count}"
                before = execute("postgres", f"""
                    CREATE DATABASE {database} TEMPLATE card_seed STRATEGY FILE_COPY;
                    SELECT count(*) FROM pg_buffercache
                    WHERE reldatabase=(SELECT oid FROM pg_database WHERE datname='{database}');
                """)
                if before.strip() != "0":
                    raise ValueError("The new database already had resident shared buffers.")
                # No cohort lookup in the copy before EXPLAIN. The control
                # queries in the ordinary profile would warm these relations.
                script, steps = scenario(trade, count, listing)
                result = execute(database, r"""
                    BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
                    SET LOCAL statement_timeout='5s';
                    SELECT to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD') day_key \gset
                """ + script + "\nROLLBACK;", viewer=VIEWER)
                rows = summarize(result, steps, size)
                if not any(row["shared_reads"] for row in rows if not row["repeat"]):
                    raise ValueError("No first-pass shared reads observed. Check the fixture.")
                yield dict(inventory=size, initial_buffers=0, statements=rows)


def main():
    container = workspace()

    def execute(database, sql, **variables):
        args = ["docker", "exec", "-i", container, "psql", "-XAtq", "-U", "postgres", "-d", database,
                "-v", "ON_ERROR_STOP=1"]
        for key, value in variables.items():
            args.extend(["-v", f"{key}={value}"])
        result = subprocess.run(args, input=sql, text=True, capture_output=True, timeout=60)
        if result.returncode:
            raise RuntimeError(f"Failed to prepare or measure {database}. Verify the workspace fixture.")
        return result.stdout

    print(json.dumps(list(measure(execute))))


if __name__ == "__main__":
    main()
