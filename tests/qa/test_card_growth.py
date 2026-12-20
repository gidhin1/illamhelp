"""Guard the read-only card measurement and its regression verdict."""
import importlib.util
import json
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("plans", Path(__file__).parents[1] / "postgres/card_growth.py")
plans = importlib.util.module_from_spec(spec)
spec.loader.exec_module(plans)


class CardGrowthTest(unittest.TestCase):
    def test_query_matrix_tracks_the_repository_and_page_boundary(self):  # TC-NFR-007-A
        for inventory in [100, 1000]:
            sql, samples = plans.profile(inventory)
            self.assertIn("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY", sql)
            self.assertTrue(sql.endswith("ROLLBACK;"))
            self.assertEqual(sql.count(plans.EXPLAIN), len(samples))
            for repeat in (False, True):
                for listing, stage in [("discover", "authority"), ("workers", "hydration")]:
                    pages = [(size, offset) for tab, size, again, offset, name, _ in samples
                             if tab == listing and name == stage and again == repeat]
                    self.assertEqual(pages, [(1, 0), (10, 0), (25, 0), (25, 20)])

    def test_worker_plan_detects_directory_walk_and_omits_identifiers(self):  # TC-NFR-007-A
        scan = {"Node Type": "Seq Scan", "Relation Name": "private-test-table", "Filter": "private-query",
                "Actual Rows": 25, "Actual Loops": 1, "Rows Removed by Filter": 976}
        plan = {"Node Type": "Nested Loop", "Actual Rows": 25, "Shared Hit Blocks": 8,
                "Shared Read Blocks": 2, "Plans": [scan]}
        sample = [("workers", 25, False, 0, "hydration", 25)]

        def check():
            return plans.summarize(json.dumps([{"Plan": plan, "Execution Time": 4}]), sample, 1000)

        with self.assertRaisesRegex(ValueError, "entire test inventory"):
            check()
        scan.update({"Node Type": "Index Scan", "Actual Rows": 1, "Actual Loops": 25, "Rows Removed by Filter": 0})
        report = check()
        self.assertEqual(report[0]["examined"], 25)
        self.assertNotIn("private", json.dumps(report))
        plan["Actual Rows"] = 24
        with self.assertRaisesRegex(ValueError, "did not return 25 rows"):
            check()
