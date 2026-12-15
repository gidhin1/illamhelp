"""Synthetic fixtures for private runner report ingestion."""
from pathlib import Path
import json
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from scripts import qa_results as results


CASE = "TC-DSC-002-P01"
SECOND = "TC-ALT-005-P01"
PRIVATE = "SYNTHETIC-PRIVATE-456"


class ReportTest(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "report"

    def read(self, fmt, body):
        if isinstance(body, bytes):
            self.path.write_bytes(body)
        else:
            source = body if isinstance(body, str) else json.dumps(body)
            self.path.write_text(source, encoding="utf-8")
        rows = results.parse(self.path, fmt, {CASE, SECOND})
        self.assertNotIn(PRIVATE, json.dumps(rows))
        for row in rows:
            self.assertEqual(set(row), {"case", "name", "result", "fingerprint", "attempt"})
            self.assertRegex(row["fingerprint"], r"^[0-9a-f]{64}$")
            self.assertGreaterEqual(row["attempt"], 1)
            self.assertIn(row["result"], ("Pass", "Fail", "Blocked", "Not run"))
        return rows

    def test_surefire_states_and_private_outputs(self):
        xml = f"""<?xml version="1.0" encoding="UTF-8"?>
            <testsuite name="{PRIVATE}" tests="4" errors="1" failures="1" skipped="1">
              <properties><property name="token" value="{PRIVATE}"/></properties>
              <testcase name="[{CASE}] finds ജോലി {PRIVATE}" classname="Search">
                <system-out>Bearer {PRIVATE}</system-out>
              </testcase>
              <testcase name="{SECOND}"><failure message="{PRIVATE}">trace</failure></testcase>
              <testcase name="unnamed"><error type="Setup">{PRIVATE}</error></testcase>
              <testcase name="skip"><skipped message="{PRIVATE}"/></testcase>
            </testsuite>"""
        rows = self.read("junit", xml)
        self.assertEqual([r["result"] for r in rows], ["Pass", "Fail", "Blocked", "Not run"])
        self.assertEqual([r["case"] for r in rows], [CASE, SECOND, None, None])

    def test_surefire_retry_orders(self):
        rows = self.read("junit", f"""<testsuite name="worker" tests="2" failures="1">
            <testcase name="{CASE}"><flakyFailure/><flakyError/></testcase>
            <testcase name="{SECOND}"><failure/><rerunError/><rerunFailure/></testcase>
        </testsuite>""")
        self.assertEqual([r["result"] for r in rows], ["Fail", "Blocked", "Pass", "Fail", "Blocked", "Fail"])
        self.assertEqual([r["attempt"] for r in rows], [1, 2, 3, 1, 2, 3])
        self.assertEqual(len({r["fingerprint"] for r in rows}), 2)

    def test_mobile_namespaces_duplicate_attempts_and_unmapped_names(self):
        rows = self.read("junit", f"""<testsuites xmlns="urn:test">
            <testsuite name="Android">
              <testcase classname="JobsTest" name="{CASE}"><failure/></testcase>
              <testcase classname="JobsTest" name="{CASE}"/>
              <testcase name="notSelected" status="notrun"/>
            </testsuite>
            <testsuite name="iPhone">
              <testcase classname="JobsTest" name="{CASE}"/>
              <testcase name="-[MemberTests testApply]" status="success"/>
            </testsuite>
        </testsuites>""")
        self.assertEqual([r["case"] for r in rows], [CASE, CASE, None, CASE, None])
        self.assertEqual([r["result"] for r in rows], ["Fail", "Pass", "Not run", "Pass", "Pass"])
        self.assertEqual([r["attempt"] for r in rows], [1, 2, 1, 1, 1])
        self.assertNotEqual(rows[0]["fingerprint"], rows[3]["fingerprint"])

    def test_junit_incomplete_or_contradictory_evidence(self):
        for body in ('<testsuite failures="1"><testcase name="unclear"/></testsuite>',
                     '<testsuite errors="1"/>', '<testsuite><testcase/></testsuite>',
                     '<testsuite tests="2"><testcase name="only one"/></testsuite>',
                     '<testsuite tests="0"><testcase name="extra"/></testsuite>',
                     '<testsuite tests="2"><testcase name="one"><flakyFailure/></testcase></testsuite>',
                     '<testsuite><testcase name="unclear" status=""/></testsuite>',
                     '<testsuite><testcase name="unclear" status="interrupted"/></testsuite>',
                     '<testsuite><testcase name="unclear"><unknown/></testcase></testsuite>'):
            with self.subTest(body=body):
                self.assertEqual(self.read("junit", body)[-1]["result"], "Blocked")

    def test_explicit_unambiguous_leaf_id_only(self):
        for title in ("unknown", "TC-XYZ-999-A", f"prefix{CASE}", f"{CASE}-extension",
                      f"{CASE} {SECOND}", f"{CASE} TC-XYZ-999-A"):
            with self.subTest(title=title):
                row = self.read("junit", f'<testsuite name="{CASE}"><testcase name="{title}"/></testsuite>')[0]
                self.assertIsNone(row["case"])

    def test_vitest_json_assertions_without_disclosing_metadata(self):
        suite = {"name": "/work/packages/shared-types/test/example.test.ts", "status": "failed",
                 "assertionResults": [
                     {"title": CASE + " " + PRIVATE, "fullName": "suite " + CASE,
                      "ancestorTitles": ["suite"], "status": "passed", "meta": {"value": PRIVATE}},
                     {"title": SECOND, "status": "failed", "failureMessages": [PRIVATE]},
                     {"title": "todo", "status": "todo"}, {"title": "pending", "status": "pending"},
                     {"title": "skipped", "status": "skipped"}, {"title": "unknown", "status": "other"},
                     {"title": "unmapped", "ancestorTitles": [CASE], "status": "passed"}]}
        body = {"success": False, "testResults": [suite]}
        rows = self.read("vitest", body)
        self.assertEqual([r["result"] for r in rows],
                         ["Pass", "Fail", "Not run", "Not run", "Not run", "Blocked", "Pass"])
        self.assertEqual([r["case"] for r in rows], [CASE, SECOND, None, None, None, None, None])
        suite["name"] = "/runner/packages/shared-types/test/example.test.ts"
        suite["assertionResults"][0]["duration"] = 5
        self.assertEqual(rows, self.read("vitest", body))

    def test_vitest_failed_setup_or_contradictory_pass(self):
        test = {"fullName": CASE, "status": "passed"}
        for report in (
            {"testResults": [{"status": "failed", "assertionResults": [], "message": PRIVATE}]},
            {"testResults": [{"status": "failed", "assertionResults": [test]}]},
            {"success": False, "testResults": [{"assertionResults": [test]}]},
            {"numFailedTests": 1, "testResults": [{"assertionResults": [test]}]},
            {"numPassedTests": 0, "testResults": [{"assertionResults": [test]}]},
            {"testResults": [{"assertionResults": [{**test, "failureMessages": [PRIVATE]}]}]},
            {"testResults": [{"assertionResults": [{**test, "retryCount": 2}]}]},
        ):
            with self.subTest(report=report):
                self.assertEqual(self.read("vitest", report)[0]["result"], "Blocked")

    @staticmethod
    def browser(tests):
        spec = {"title": CASE + " " + PRIVATE, "file": "list.spec.ts", "tests": tests}
        return {"suites": [{"title": "file", "specs": [], "suites": [
            {"title": PRIVATE, "specs": [spec]}]}], "errors": []}

    def test_playwright_projects_keep_retries_and_drop_payloads(self):
        report = self.browser([
            {"projectName": "webkit", "expectedStatus": "passed", "status": "flaky", "results": [
                {"retry": 0, "status": "timedOut", "errors": [{"message": PRIVATE}]},
                {"retry": 1, "status": "failed", "stdout": [{"text": PRIVATE}]},
                {"retry": 2, "status": "passed", "attachments": [{"body": PRIVATE}]}]},
            {"projectName": "chromium", "status": "expected", "results": [{"status": "passed"}]},
            {"projectName": "firefox", "status": "skipped", "results": []}])
        rows = self.read("playwright", report)
        self.assertEqual([r["result"] for r in rows], ["Fail", "Fail", "Pass", "Pass", "Not run"])
        self.assertEqual([r["attempt"] for r in rows], [1, 2, 3, 1, 1])
        self.assertEqual(len({r["fingerprint"] for r in rows}), 3)
        self.assertTrue(all(r["case"] == CASE for r in rows))

    def test_playwright_expected_failures_and_incomplete_results(self):
        report = self.browser([
            {"expectedStatus": "failed", "status": "expected", "results": [{"status": "failed"}]},
            {"expectedStatus": "failed", "status": "unexpected", "results": [{"status": "passed"}]},
            {"status": "expected", "results": []},
            {"results": [{"status": "interrupted"}]},
            {"results": [{"status": "skipped"}]},
            {"results": [{"status": "passed", "retry": 2}]},
            {"results": [{"status": "passed", "error": {"message": PRIVATE}}]},
            {"results": [{}]}])
        self.assertEqual([r["result"] for r in self.read("playwright", report)],
                         ["Fail", "Fail", "Blocked", "Blocked", "Not run", "Blocked", "Blocked", "Blocked"])
        report["errors"] = [{"message": PRIVATE}]
        report["suites"][0]["suites"][0]["specs"][0]["tests"] = [{"results": [{"status": "passed"}]}]
        self.assertEqual([r["result"] for r in self.read("playwright", report)], ["Blocked", "Blocked"])

    def test_refuse_unsafe_or_malformed_inputs(self):
        dtd = f'<!DOCTYPE testsuite [<!ENTITY private "{PRIVATE}">]><testsuite/>'
        for fmt, body in [
            ("junit", dtd), ("junit", dtd.encode("utf-16")), ("junit", "<testsuite>"),
            ("junit", "<notjunit/>"), ("junit", "<testsuite/>"),
            ("vitest", '{"testResults": [], "testResults": []}'), ("vitest", "{"),
            ("vitest", {"testResults": [None]}), ("vitest", {"testResults": [{"assertionResults": {}}]}),
            ("playwright", []), ("playwright", {"suites": []}), ("playwright", {"suites": [None]}),
            ("playwright", self.browser([{"results": [{"status": "passed", "retry": -1}]}])),
            ("playwright", self.browser([{"results": [{"status": "passed", "retry": True}]}])),
            ("unknown", {}),
        ]:
            with self.subTest(fmt=fmt), self.assertRaises(ValueError) as raised:
                self.read(fmt, body)
            self.assertNotIn(PRIVATE, str(raised.exception))

    def test_limits_and_regular_files(self):
        with patch.object(results, "MAX_BYTES", 16), self.assertRaisesRegex(ValueError, "size limit"):
            self.read("junit", b"x" * 17)
        with patch.object(results, "MAX_ATTEMPTS", 1), self.assertRaisesRegex(ValueError, "attempt limit"):
            self.read("junit", '<testsuite><testcase name="one"/><testcase name="two"/></testsuite>')
        with patch.object(results, "MAX_XML_ELEMENTS", 2), self.assertRaisesRegex(ValueError, "structure"):
            self.read("junit", '<testsuite><properties/><testcase name="one"/></testsuite>')
        with self.assertRaisesRegex(ValueError, "structure"):
            self.read("junit", "<testsuite>" * 130 + "</testsuite>" * 130)
        with self.assertRaisesRegex(ValueError, "regular"):
            results.parse(self.path.parent, "junit", set())
        link = self.path.with_suffix(".link")
        link.symlink_to(self.path)
        with self.assertRaisesRegex(ValueError, "regular"):
            results.parse(link, "junit", set())


if __name__ == "__main__":
    unittest.main()
