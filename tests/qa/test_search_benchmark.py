"""The search comparison must prove which requests can read the public index."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import UUID

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "postgres"))
import compare_job_search as benchmark
from seed_search_pilot import pilot_cases


class SearchBenchmarkTest(unittest.TestCase):
    def test_only_public_posted_keywords_can_issue_hints(self):
        self.assertTrue(benchmark.uses_index({"q": "repair"}))
        self.assertTrue(benchmark.uses_index({"q": "repair", "statuses": "accepted, posted", "minSeekerRating": "0"}))
        for query in ({"category": "repair"}, {"q": "  "}, {"q": "repair", "visibility": "connections_only"},
                      {"q": "repair", "statuses": "accepted"}, {"q": "repair", "minSeekerRating": 1}):
            with self.subTest(query=query):
                self.assertFalse(benchmark.uses_index(query))

    def test_pilot_detects_missing_or_extra_index_queries(self):
        ids = iter(range(1, 500))
        cases = pilot_cases(lambda _: str(UUID(int=next(ids))))
        self.assertEqual(108, len(cases))
        result = {"p95_ms": 7, "top_five_relevance": {"en": 1}}
        with patch.object(benchmark, "compare", return_value=result):
            with patch.object(benchmark, "index_search_count", side_effect=[5, 89, 89]):
                report = benchmark.compare_providers("index", "sql", "stats", cases, workers=1)
                self.assertEqual({"legacy": 84, "postgresql": 0}, report["opensearch_queries"])
            for counts in ([0, 83, 83], [0, 85, 85], [0, 84, 85]):
                with self.subTest(counts=counts), patch.object(benchmark, "index_search_count", side_effect=counts):
                    with self.assertRaisesRegex(ValueError, "Search provider check failed"):
                        benchmark.compare_providers("index", "sql", "stats", cases, workers=1)
