"""Compare two staging APIs against independently judged search queries."""

import argparse
import base64
import concurrent.futures
import json
import math
import os
import statistics
import sys
import time
import urllib.parse
import urllib.request
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts import fixture_provenance as fixtures
from seed_search_pilot import is_pilot


def index_search_count(stats_url):
    request = urllib.request.Request(stats_url)
    username = os.getenv("SEARCH_BENCHMARK_OPENSEARCH_USERNAME")
    password = os.getenv("SEARCH_BENCHMARK_OPENSEARCH_PASSWORD")
    if bool(username) != bool(password):
        raise ValueError("Set both OpenSearch benchmark credential variables or neither")
    if username:
        credentials = base64.b64encode(f"{username}:{password}".encode()).decode()
        request.add_header("Authorization", "Basic " + credentials)
    with urllib.request.urlopen(request, timeout=10) as response:
        stats = json.load(response)
    if len(stats["indices"]) != 1 or stats["_shards"]["failed"]:
        raise ValueError("Use a dedicated, healthy OpenSearch index for the benchmark")
    return stats["_all"]["total"]["search"]["query_total"]


def compare(base_url, cases, workers):
    def measure(case):
        params = urllib.parse.urlencode({**case["query"], "limit": 5})
        token = os.environ[case["token_env"]]
        request = urllib.request.Request(
            base_url.rstrip("/") + "/jobs/search?" + params,
            headers={"Authorization": "Bearer " + token},
        )
        start = time.monotonic()
        with urllib.request.urlopen(request, timeout=10) as response:
            jobs = json.load(response)
        elapsed_ms = (time.monotonic() - start) * 1000
        result_ids = {job["id"] for job in jobs}
        if result_ids.intersection(case["forbidden_ids"]):
            raise ValueError(f"Search returned a job outside the member's visibility for case {case.get('id', 'unknown')}")
        relevant = set(case["relevant_ids"])
        recall = len(relevant.intersection(result_ids)) / min(len(relevant), 5) if relevant else float(not jobs)
        return case["language"], recall, elapsed_ms, not jobs

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        measurements = list(pool.map(measure, cases))
    timings = sorted(item[2] for item in measurements)
    relevance = defaultdict(list)
    for language, score, _, _ in measurements:
        relevance[language].append(score)
    return {
        "top_five_relevance": {language: statistics.mean(scores) for language, scores in relevance.items()},
        "cases_by_language": {language: len(scores) for language, scores in relevance.items()},
        "zero_result_rate": statistics.mean(missed for _, _, _, missed in measurements),
        "p95_ms": timings[math.ceil(0.95 * len(timings)) - 1],
    }


def uses_index(query):
    statuses = {item.strip().lower() for item in query.get("statuses", "").split(",") if item.strip()}
    return (bool(query.get("q", "").strip()) and query.get("visibility", "").strip().lower() != "connections_only"
            and (not statuses or "posted" in statuses) and float(query.get("minSeekerRating", 0)) == 0)


def compare_providers(legacy_api, postgresql_api, stats_url, cases, workers, warmup=1):
    for _ in range(warmup):
        compare(legacy_api, cases, workers)
        compare(postgresql_api, cases, workers)
    # Run each engine in a separate interval on an otherwise idle, single-primary index.
    before = index_search_count(stats_url)
    legacy = compare(legacy_api, cases, workers)
    after_legacy = index_search_count(stats_url)
    postgres = compare(postgresql_api, cases, workers)
    after_postgres = index_search_count(stats_url)

    legacy_queries = after_legacy - before
    postgres_queries = after_postgres - after_legacy
    # Only keyword queries can use a public ranking hint.
    expected = sum(uses_index(case["query"]) for case in cases)
    if not expected or legacy_queries != expected or postgres_queries != 0:
        raise ValueError(
            f"Search provider check failed. Expected {expected} public-index and zero PostgreSQL "
            f"OpenSearch queries, observed {legacy_queries} and {postgres_queries}. "
            "Check fallback logs, index configuration, and concurrent traffic."
        )

    passed = postgres["p95_ms"] <= 1.10 * legacy["p95_ms"] and all(
        postgres["top_five_relevance"][language] >= 0.95 * score
        for language, score in legacy["top_five_relevance"].items()
    )
    return {"legacy": legacy, "postgresql": postgres,
            "opensearch_queries": {"legacy": legacy_queries, "postgresql": postgres_queries}, "passed": passed}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("legacy_api")
    parser.add_argument("postgresql_api")
    parser.add_argument("judgments", type=Path)
    parser.add_argument("--opensearch-stats-url", required=True, help="Exact URL for the benchmark index's _stats/search")
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--warmup", type=int, default=1, help="Unmeasured passes per provider")
    fixtures.arguments(parser)
    args = parser.parse_args()
    try:
        cases = fixtures.read(args.judgments)
        groups = {case["language"] for case in cases}
        for case in cases:
            if set(case) != {"id", "language", "token_env", "query", "relevant_ids", "forbidden_ids"}:
                raise ValueError("Unexpected search fields")
            if not case["token_env"].startswith("BENCH_"):
                raise ValueError("Use dedicated benchmark accounts")
            fixtures.check_redacted([case["language"], case["token_env"], *case["query"],
                                     *(str(value) for value in case["query"].values())])
        receipt = fixtures.intake(parser, args, cases, "job-search", [case["id"] for case in cases],
                                  pilot=is_pilot(cases))
    except (ValueError, KeyError, TypeError, AttributeError, OSError, RecursionError):
        parser.error("Search evaluation blocked. Check the fixture, its approval and current withdrawals privately.")
    if len(cases) < 100 or not {"en", "ml", "transliterated"}.issubset(groups):
        parser.error("Provide at least 100 judgments spanning en, ml, and transliterated")
    if args.workers < 1:
        parser.error("Provide at least one worker")
    if args.warmup < 0:
        parser.error("Warm-up passes must be zero or greater")
    try:
        result = compare_providers(
            args.legacy_api, args.postgresql_api, args.opensearch_stats_url, cases, args.workers, args.warmup
        )
    except (KeyError, OSError, ValueError):
        parser.exit(2, "Benchmark invalid. Check provider counts, credentials, access and visibility privately.\n")
    result["corpus"] = receipt or {"synthetic": True}
    print(json.dumps(result, indent=2))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
