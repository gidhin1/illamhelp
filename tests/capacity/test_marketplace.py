import unittest
from collections import Counter
from unittest.mock import patch
from marketplace import MIX, PHASES, pod_resource_cost, schedule, summarize, verify_writes


class MarketplaceWorkloadTest(unittest.TestCase):
    def test_matching_write_counts_cannot_hide_a_wrong_actor_or_target(self):
        report = {"phases": {"first": {"rows": [{"n": 1, "outcome": "success"}]}}}
        jobs = [{"n": 1, "action": "apply", "target": "sink-repair", "actor": 0}]
        for target, actor, matches in [("sink-repair", "poster", False), ("other", "worker", False),
                                       ("sink-repair", "worker", True)]:
            with self.subTest(target=target, actor=actor), patch("marketplace.sql", return_value=f"apply|{target}|{actor}"):
                verify_writes(report, ["worker"], [("first", 1, 1, jobs)])
                self.assertEqual(report["writesMatch"], matches)

    def test_resource_cost_excludes_reset_counters_and_accounts_for_elapsed_time(self):
        def point(time, cpu, memory, restarting):
            return {"time": time, "pods": {"stable": {"cpuNs": cpu, "workingSetBytes": memory * 1024**3},
                                          "restarted": {"cpuNs": restarting, "workingSetBytes": 1}}}
        samples = [point(50, 0, 1, 12), point(52, 1000000000, 3, 8), point(56, 3000000000, 2, 10)]
        result = pod_resource_cost(samples, 10)
        self.assertEqual(set(result), {"stable"})
        self.assertEqual(result["stable"]["cpuSecondsPer1000Success"], 300)
        self.assertEqual(result["stable"]["workingSetGiBSecondsPer1000Success"], 1400)
        self.assertIsNone(pod_resource_cost(samples, 0)["stable"]["cpuSecondsPer1000Success"])

    def test_seed_repeats_actions_and_hot_market_without_moving_arrivals(self):
        plan = schedule(1616, 80, PHASES)
        self.assertEqual(plan, schedule(1616, 80, PHASES))
        alternate = schedule(1617, 80, PHASES)
        self.assertNotEqual(plan, alternate)
        for (_, rate, seconds, jobs), (_, _, _, others) in zip(plan, alternate):
            self.assertEqual([j["atMs"] for j in jobs], [j["atMs"] for j in others])
            self.assertEqual(len(jobs), seconds*rate)
            self.assertEqual(Counter(j["action"] for j in jobs), Counter(MIX*(len(jobs)//len(MIX))))
        targets = [j["target"] for _,_,_,jobs in plan for j in jobs if "target" in j]
        self.assertEqual(len(targets), len(set(targets)))
        hot = sum(j["area"] == "Pune" for _,_,_,jobs in plan for j in jobs)
        self.assertTrue(0.75 < hot / sum(len(jobs) for _,_,_,jobs in plan) < 0.85)

    def test_dropped_and_rejected_work_stays_in_the_denominator(self):
        result = summarize([
            {"outcome":"generator_drop","lagMs":140,"calls":[]},
            {"outcome":"http_429","lagMs":2,"elapsedMs":15,"calls":[{"lane":"api","status":429}]},
            {"outcome":"success","lagMs":5,"elapsedMs":45,"calls":[{"lane":"api","status":200}]},
        ], 1, 2000)
        self.assertEqual(result["offered"], 3)
        self.assertEqual(result["dispatched"], 2)
        self.assertEqual(result["completedPerSecond"], 0.5)
        self.assertEqual(result["successP99Ms"], 45)
        self.assertEqual(result["transport"], {"api":{"429":1,"200":1}})


if __name__ == "__main__":
    unittest.main()
