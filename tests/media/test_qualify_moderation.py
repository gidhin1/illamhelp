import hashlib
import unittest

from qualify_moderation import error_upper_bound, evaluate, fixtures


def reviewed_fixture(data):
    sources = [{"id": row["id"], "sha256": hashlib.sha256(row["id"].encode()).hexdigest(),
                "origin": "synthetic", "split": "holdout", "provenance": "evidence-sandbox", "derivatives": []}
               for row in data["observations"]]
    manifest = {"purpose": "moderation", "prepared_by": "lab", "sources": sources}
    return manifest, {"reviews": [{"digest": fixtures.fingerprint(data, manifest),
                                   "reviewers": ["mock-a", "mock-b"], "approval": "evidence-sandbox"}],
                      "withdrawn": []}


class QualificationTest(unittest.TestCase):
    def test_small_error_free_samples_fail(self):
        self.assertGreater(error_upper_bound(0, 100), 0.01)
        self.assertLess(error_upper_bound(0, 299), 0.01)

    def test_missing_decisions_and_wrong_rejection_reasons_fail(self):
        data = {
            "split": "holdout",
            "policy_version": "test-policy",
            "detector_revision": "test-detector",
            "targets": [
                {"kind": "photo", "decision": "reject", "reason": "contact"},
                {"kind": "video", "decision": "approve"},
            ],
            "observations": [{
                "id": "fixture",
                "kind": "photo",
                "decision": "reject",
                "reason": "contact",
                "reviewer_violations": ["explicit"],
                "serious_violation": True,
            }],
        }
        report = evaluate(data, *reviewed_fixture(data))
        self.assertFalse(report["passed"])
        self.assertEqual(report["gates"][0]["errors"], 1)
        self.assertEqual(report["gates"][1]["samples"], 0)

    def test_cannot_qualify_on_calibration_examples(self):
        with self.assertRaisesRegex(ValueError, "holdout"):
            evaluate({"split": "calibration"}, {}, {})

    def test_synthetic_perfect_score_cannot_qualify_or_leak_sample_details(self):
        data = {"split": "holdout", "policy_version": "test-policy", "detector_revision": "test-detector",
                "targets": [{"kind": "video", "decision": "approve"}],
                "observations": [{"kind": "video", "decision": "approve", "serious_violation": False,
                                  "reviewer_violations": [], "id": f"private-sample-{i}"} for i in range(299)]}
        manifest, register = reviewed_fixture(data)
        report = evaluate(data, manifest, register)
        self.assertTrue(report["gates"][0]["passed"])
        self.assertFalse(report["passed"])
        self.assertNotIn("private-sample", str(report))
        self.assertNotIn("mock-a", str(report))
        register["withdrawn"].append(manifest["sources"][0]["sha256"])
        with self.assertRaisesRegex(ValueError, "Withdrawn"):
            evaluate(data, manifest, register)

    def test_extra_raw_fields_or_pasted_contact_codes_fail_even_with_review(self):
        data = {"split": "holdout", "policy_version": "test-policy", "detector_revision": "test-detector",
                "targets": [{"kind": "photo", "decision": "approve"}],
                "observations": [{"kind": "photo", "decision": "review", "serious_violation": False,
                                  "reviewer_violations": [], "id": "blind-aa"}]}
        for extra in ({"ocr": "discard"}, {"reviewer_violations": ["mock@example.invalid"]},
                      {"reason": "0000 0000 0000"}):
            trial = {**data, "observations": [{**data["observations"][0], **extra}]}
            with self.subTest(fields=list(extra)), self.assertRaises(ValueError):
                evaluate(trial, *reviewed_fixture(trial))


if __name__ == "__main__":
    unittest.main()
