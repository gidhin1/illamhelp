"""Read-only TC-NFR-007-A SQL profiles for tests/fixtures/card_growth.py.

Run with --postgres-container ID --inventory 100, then --inventory 1000 after
expansion. Only aggregate metrics and scan types leave this process. The
first observation is not a claim of cold operating-system or database caches.
"""
import argparse
import json
from pathlib import Path
import re
import subprocess


API = Path(__file__).resolve().parents[2] / "api-java/src/main/java/com/illamhelp/api"
JOBS = (API / "jobs/JobLists.java").read_text()
DISCOVER = (API / "jobs/DiscoverCandidates.java").read_text()
PEOPLE = (API / "connections/PeopleDirectory.java").read_text()
WINDOWS = (API / "common/RankedWindows.java").read_text()
EXPLAIN = "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "


def fragment(source, pattern):
    match = re.search(pattern, source, re.S)
    if not match:
        raise ValueError("Repository changed. Review the card query profile.")
    return match[1]


def discover(trade, remaining, continuation):
    """Newest, trade and area only. The fixture fits one candidate round."""
    intent = fragment(DISCOVER, r'Intent resolve\(.*?db.sql\("""(.*?)"""').replace(r"\\:", ":")
    intent = intent.replace(":trade", repr(trade)).replace(":area", "'Pune'").replace(":q", "''")
    yield "intent", 1, intent.replace(":rankText", "false")
    eligibility = fragment(JOBS, r'String DISCOVER_ELIGIBILITY = """(.*?)"""')
    columns = fragment(JOBS, r'String CARD_COLUMNS = """(.*?)"""')
    neighbors = fragment(DISCOVER, r'String NEIGHBORS = """(.*?)"""')
    neighbors += (fragment(DISCOVER, r'String continuation = .*? : "(.*?)";') if continuation else "")
    neighbors += fragment(DISCOVER, r'String heads = NEIGHBORS \+ continuation \+ "(.*?)";')
    tail = fragment(DISCOVER, r'sql.append\("( AND j.discover_trade=:trade)"\)')
    tail += fragment(DISCOVER, r'sql.append\("( AND j.discover_area=:area)"\)')
    tail = tail.replace(":trade", repr(trade.lower())).replace(":area", "'pune'")
    if continuation:
        tail += " AND (j.created_at,j.id) < (:afterTime,:afterId)"
    tail += " ORDER BY j.created_at DESC, j.id DESC LIMIT "
    for source in ("TRADE", "RECENT", "CONNECTION", "AUTHORITY"):
        authority = source == "AUTHORITY"
        connection = source == "CONNECTION"
        cap = 21 if authority else int(fragment(DISCOVER, source + r"\((\d+)\)"))
        query = (neighbors if connection else "") + " SELECT " + (columns if authority else "j.id, j.created_at")
        query += " FROM heads JOIN jobs j ON j.id=heads.job_id " if connection else " FROM jobs j "
        query += eligibility + (" AND j.id IN (:job_ids)" if authority else "") + tail + str(cap)
        # Row 17 is the twentieth newest of the 25 electrical jobs (36..12).
        query = query.replace(":afterTime", "timestamptz '2026-01-01 00:00:17+00'")
        query = query.replace(":afterId", "md5('job-17')::uuid")
        yield source.lower(), 0 if connection else min(cap, remaining), query


def workers(trade):
    source = fragment(PEOPLE, r'String source = workers\s+\? "([^"]+)"')
    cap = fragment(WINDOWS, r'int CAP = (\d+);')
    select = fragment(PEOPLE, r'db.sql\("(SELECT candidate FROM )" \+ source') + source
    select += fragment(PEOPLE, r'" \+ source \+ "( ORDER BY priority,tie LIMIT :cap)"')
    eligible = fragment(PEOPLE, r'String eligibility = workers \? """(.*?)"""')
    hydrate = fragment(PEOPLE, r'"""(\s*WITH filters AS .*?)""".formatted\(eligibility\)').replace("%s", eligible)
    for statement in (select, hydrate):
        statement = statement.replace(":q", repr(trade)).replace(":area", "'Pune'").replace(":wider", "''")
        yield statement.replace(":day", ":'day_key'").replace(":cap", cap).replace(":ids", ":worker_ids")


MARKETS = (("Plumbing", 1), ("Painting", 10), ("Electrical", 25))
LISTS = ("discover", "workers")


def scenario(trade, count, listing):
    """Replay a first page, any continuation, then repeat the same search."""
    sql, samples = [], []
    for repeat in (False, True):
        for offset in range(0, count, 20):
            remaining = count - offset
            if listing == "discover":
                for name, expected, query in discover(trade, remaining, offset > 0):
                    samples.append(("discover", count, repeat, offset, name, expected))
                    sql.append(EXPLAIN + query + ";")
                    # Bind actual candidates without adding a subquery to the authority plan.
                    # Trade and recent are identical here and the viewer has no connections.
                    if name == "trade":
                        sql.append(f"SELECT string_agg(quote_literal(id), ',') job_ids FROM ({query}) s \\gset")
                continue
            select, hydrate = workers(trade)
            if not offset:
                samples.append(("workers", count, repeat, offset, "selection", count))
                sql.append(EXPLAIN + select + ";")
            # Match RankedWindows' cached order and 2*(20+1) hydration ceiling.
            # This setup SELECT is outside the timed plan, not an extra production call.
            sql.append(f"SELECT string_agg(quote_literal(candidate), ',') worker_ids "
                       f"FROM (SELECT candidate FROM ({select}) s OFFSET {offset} LIMIT 42) w \\gset")
            samples.append(("workers", count, repeat, offset, "hydration", remaining))
            sql.append(EXPLAIN + hydrate + ";")
    return "\n".join(sql).replace(":actor", ":'viewer'::uuid"), samples


def profile(inventory):
    sql = [
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;",
        "SET LOCAL statement_timeout='5s';",
        # A wrong database, scale or ambiguous viewer must stop before EXPLAIN.
        f"""SELECT id viewer, to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD') day_key
            FROM users WHERE username ~ '^qa[0-9a-f]{{10}}$'
              AND (SELECT count(*) FROM jobs)={inventory}
              AND (SELECT count(*) FROM users WHERE username ~ '^cardworker[0-9]{{4}}$')={inventory}
              AND (SELECT count(*) FROM jobs WHERE location_label='Pune')=36
              AND (SELECT count(*) FROM profiles WHERE city='Pune')=36 \\gset"""
    ]
    samples = []
    for trade, count in MARKETS:
        for listing in LISTS:
            script, steps = scenario(trade, count, listing)
            sql.append(script)
            samples.extend(steps)
    sql.append("ROLLBACK;")
    return "\n".join(sql), samples


def scans(node):
    # Match DiscoverCandidatesHttpTest. Per-loop EXPLAIN values can be rounded.
    if node["Node Type"].endswith("Scan") and "Relation Name" in node and node["Actual Loops"]:
        rows = node["Actual Loops"] * (node["Actual Rows"] + node.get("Rows Removed by Filter", 0)
                                      + node.get("Rows Removed by Index Recheck", 0))
        yield {"type": node["Node Type"], "loops": node["Actual Loops"], "examined": rows}
    for child in node.get("Plans", []):
        yield from scans(child)


def summarize(data, samples, inventory):
    output = []
    decoder = json.JSONDecoder()
    for listing, count, repeat, offset, stage, expected in samples:
        data = data.lstrip()
        result, end = decoder.raw_decode(data)
        data = data[end:]
        plan = result[0]["Plan"]
        if plan["Actual Rows"] != expected:
            raise ValueError(f"{listing} {count} {stage} did not return {expected} rows")
        nodes = list(scans(plan))
        # The larger fixture exposed a full directory walk for just one page.
        # Small tables can legitimately fit a cheaper sequential plan.
        if stage == "hydration" and inventory == 1000 and any(
                n["type"] == "Seq Scan" and n["examined"] >= inventory * n["loops"] for n in nodes):
            raise ValueError(f"Worker page at offset {offset} scanned the entire test inventory")
        output.append(dict(listing=listing, eligible=count, repeat=repeat, offset=offset, stage=stage,
                           returned=plan["Actual Rows"], examined=sum(n["examined"] for n in nodes),
                           shared_hits=plan["Shared Hit Blocks"], shared_reads=plan["Shared Read Blocks"],
                           execution_ms=result[0]["Execution Time"], scans=nodes))
    if data.strip():
        raise ValueError("Unexpected database output")
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--postgres-container", required=True)
    parser.add_argument("--inventory", required=True, type=int, choices=(100, 1000))
    args = parser.parse_args()
    query, samples = profile(args.inventory)
    command = ["docker", "exec", "-i", args.postgres_container, "sh", "-c",
               'exec psql -XAtq -U "${POSTGRES_USER:-postgres}" -d illamhelp_cards_local -v ON_ERROR_STOP=1']
    result = subprocess.run(command, input=query, capture_output=True, text=True)
    if result.returncode:
        raise SystemExit("Profile failed. Check the isolated database, cohort scale, login and query contracts.")
    print(json.dumps({"inventory": args.inventory, "statements": summarize(result.stdout, samples, args.inventory)}))
