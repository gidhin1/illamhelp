"""LNG-003. Synthetic metadata only. No reviewer identities or production approvals."""
import csv
from copy import deepcopy
from hashlib import sha256
from pathlib import Path
import unittest

from scripts import language_review as review


def digest(text):
    return sha256(text.encode()).hexdigest()


class LanguageReviewTest(unittest.TestCase):
    def setUp(self):
        self.terms = review.catalogue()
        self.source = {
            term: {"terms": [term], "digest": digest(self.terms[term]["example"]), "risk": "critical"}
            for term in ("approve_verification", "reject_verification", "verification_pending",
                         "payment_sent", "payment_received", "grant")
        }
        self.draft = {
            "locale": "en-IN", "preparer": "mock-editor", "origin": "ai-assisted",
            "source": review.source_digest(self.source, self.terms),
            "targets": {k: digest(self.terms[k]["label"]) for k in self.source},
        }
        review_digest = review.draft_digest(self.source, self.terms, self.draft)
        self.review = {
            "digest": review_digest,
            "readback": {k: [k] for k in self.source},
            "decisions": {
                role: {"actor": f"mock-{alias}", "decision": "approve", "proof": f"evidence-mock-{alias}",
                       "digest": review_digest}
                for role, alias in (("preparer", "editor"), ("reviewer", "linguist"),
                                    ("trust", "safety"), ("counsel", "legal"))
            },
        }

    def check(self, record):
        review.reconcile(self.source, self.terms, self.draft, record)

    def test_independent_review_and_specialist_controls(self):  # TC-LNG-003-A
        for role in self.review["decisions"]:
            with self.subTest(role=role):
                missing = deepcopy(self.review)
                del missing["decisions"][role]
                with self.assertRaises(ValueError):
                    self.check(missing)
        for key, value in (("actor", "mock-editor"), ("actor", "mock-legal"),
                           ("proof", "evidence-mock-safety"), ("decision", "changes-required")):
            record = deepcopy(self.review)
            record["decisions"]["reviewer"][key] = value
            with self.assertRaises(ValueError):
                self.check(record)
        self.draft["origin"] = "ai"
        with self.assertRaises(ValueError):
            review.draft_digest(self.source, self.terms, self.draft)

    def test_source_change_correction_and_signoff(self):  # TC-LNG-003-B
        self.check(self.review)
        self.source["payment_sent"]["digest"] = digest("IllamHelp does not transfer or guarantee payment.")
        with self.assertRaisesRegex(ValueError, "Source or glossary changed"):
            self.check(self.review)
        self.draft["source"] = review.source_digest(self.source, self.terms)
        self.draft["targets"]["payment_sent"] = digest("You report payment. IllamHelp does not guarantee it.")
        with self.assertRaisesRegex(ValueError, "Review does not match"):
            self.check(self.review)
        self.review["digest"] = review.draft_digest(self.source, self.terms, self.draft)
        with self.assertRaisesRegex(ValueError, "Decision covers a different draft"):
            self.check(self.review)
        for role, decision in self.review["decisions"].items():
            decision["proof"] = f"evidence-corrected-{role}"
            decision["digest"] = self.review["digest"]
        self.check(self.review)
        self.terms["grant"]["meaning"] = "Only the fields you choose."
        with self.assertRaisesRegex(ValueError, "Source or glossary changed"):
            self.check(self.review)

    def test_glossary_and_meaning_controls(self):  # TC-LNG-003-C
        for key, opposite in (("approve_verification", "reject_verification"),
                              ("verification_pending", "approve_verification"),
                              ("payment_sent", "payment_received"), ("grant", "revoke_grant")):
            record = deepcopy(self.review)
            record["readback"][key] = [opposite]
            with self.assertRaisesRegex(ValueError, "meaning"):
                self.check(record)
        self.assertIn("does not send or guarantee payment", self.terms["payment_sent"]["example"])
        self.assertIn("awaits a decision", self.terms["verification_pending"]["meaning"])

    def test_catalogue_covers_locale_and_risk_requirements(self):
        root = Path(__file__).resolve().parents[2]
        with (root / "docs/qa/traceability.csv").open(encoding="utf-8", newline="") as stream:
            known = {row["Requirement"] for row in csv.DictReader(stream)}
        self.assertFalse({row["requirement"] for row in self.terms.values()} - known)
        self.assertEqual(11, len(review.LOCALES))
        self.assertTrue({"job_owner", "worker", "applicant", "profile", "booking"} <= self.terms.keys())
        for key in ("withdraw_application", "payment_sent", "payment_received", "verification_pending",
                    "approve_verification", "reject_verification", "block", "report"):
            self.assertEqual("trust", self.terms[key]["specialist"])
        for key in ("terms", "delete_account", "grant", "revoke_grant", "withdraw_request", "analytics"):
            self.assertEqual("counsel", self.terms[key]["specialist"])

    def test_cross_locale_missing_target_and_unapproved_evidence(self):
        self.draft["locale"] = "ur-IN"
        with self.assertRaisesRegex(ValueError, "Review does not match"):
            self.check(self.review)
        self.draft["locale"] = "en-IN"
        self.review["decisions"]["reviewer"]["proof"] = "unrestricted free text"
        with self.assertRaisesRegex(ValueError, "reference"):
            self.check(self.review)
        del self.draft["targets"]["grant"]
        with self.assertRaisesRegex(ValueError, "fields"):
            self.check(self.review)

    def test_critical_wording_requires_specialist_and_target_changes_void_review(self):
        self.source = {"profile": {"terms": ["profile"], "digest": digest("View profile"), "risk": "critical"}}
        self.draft.update(source=review.source_digest(self.source, self.terms),
                          targets={"profile": digest("Open profile")})
        self.review.update(digest=review.draft_digest(self.source, self.terms, self.draft),
                           readback={"profile": ["profile"]})
        for decision in self.review["decisions"].values():
            decision["digest"] = self.review["digest"]
        del self.review["decisions"]["counsel"]
        trust = self.review["decisions"].pop("trust")
        with self.assertRaisesRegex(ValueError, "fields"):
            self.check(self.review)
        self.review["decisions"]["trust"] = trust
        self.check(self.review)
        self.draft["targets"]["profile"] = digest("Share profile")
        with self.assertRaisesRegex(ValueError, "Review does not match"):
            self.check(self.review)


if __name__ == "__main__":
    unittest.main()
