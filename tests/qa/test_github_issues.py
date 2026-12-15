"""Private defect binding and state changes, with no network or gh subprocess."""
import unittest
from copy import deepcopy
from unittest.mock import patch

from scripts import qa_github as gh


class DefectIssueTest(unittest.TestCase):
    def setUp(self):
        def mock(name, **kwargs):
            p = patch.object(gh, name, **kwargs)
            self.addCleanup(p.stop)
            return p.start()

        self.defect = dict(key="QA-0000000000000001", ref="RUN-0123456789abcdef",
                           case="TC-DSC-002-A", platform="Android", variant="large-dark",
                           gate="GAT-004", severity="S2", priority="P1", number=12,
                           status="Confirmed")
        self.issue = dict(number=12, node_id="issue-12", title="[QA] Search result missing",
                          state="open", repository_url=f"https://api.github.com/repos/{gh.REPO}",
                          labels=[dict(name="qa-defect")], body=(
                              "### Case ID\r\n\r\nTC-DSC-002-A\r\n\r\n"
                              "### Run reference\n\nRUN-0123456789abcdef\n\n"
                              "### Requirement ID\n\nDSC-002\n\n### Platform\n\nAndroid\n\n"
                              "### Test variant\n\nlarge-dark\n\n### Actual result\n\nRedacted"))
        self.card = dict(content=dict(id="issue-12", title=self.issue["title"]),
                         fields={"Case": "TC-DSC-002-A"})
        self.current = {"#12": self.card}
        self.private = mock("inspect", return_value={"qa": {"id": gh.BOARD}})
        mock("inventory", return_value=self.current)
        self.update = mock("update")
        self.graph = mock("gql")
        self.graph.return_value = {"addProjectV2ItemById": {"item": {"fullDatabaseId": 123}}}
        self.pages = [[self.issue]]
        self.writes = []
        self.api = mock("api", side_effect=self.request)

    def request(self, path, payload=None, method=None):
        if method:
            self.writes.append((method, path, payload))
            return {"number": 12}
        if "?state=all" in path:
            return self.pages[int(path.rsplit("=", 1)[1]) - 1]
        self.assertEqual(path, f"repos/{gh.REPO}/issues/12")
        return self.issue

    def sync(self, number=12, **overrides):
        fields = {"Kind": "Defect", "Case": self.defect["case"], "Platform": "Android",
                  "Status": self.defect["status"], "Run": self.defect["ref"], "Gate": "GAT-004"}
        return gh.track_issue(number, {**fields, **overrides}, defect=self.defect)

    def assert_no_writes(self):
        self.assertEqual([], self.writes)
        self.update.assert_not_called()
        self.graph.assert_not_called()

    def test_private_inspection_precedes_lookup_and_writes(self):
        self.private.side_effect = ValueError("Public project")
        for action in (lambda: gh.issue_number(self.defect),
                       lambda: gh.find_issue(self.defect["key"]), self.sync):
            with self.assertRaises(ValueError):
                action()
        self.api.assert_not_called()
        self.assert_no_writes()

    def test_matching_form_requires_explicit_number(self):
        with self.assertRaises(ValueError):
            gh.issue_number(dict(self.defect, number=None))
        with self.assertRaises(ValueError):
            gh.issue_number(dict(self.defect, number=13))
        self.assert_no_writes()
        self.assertEqual(gh.issue_number(self.defect), 12)
        self.assertEqual(self.sync(), f"{gh.BASE}/issues/12")
        self.update.assert_called_once()
        self.assertEqual(self.writes, [])

    def test_form_answers_are_exact_and_unambiguous(self):
        body = self.issue["body"]
        for value in ("TC-DSC-002-A", "RUN-0123456789abcdef", "DSC-002", "Android", "large-dark"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.issue["body"] = body.replace(value, value + "X")
                gh.issue_number(self.defect)
        self.issue["body"] = body + "\n### Platform\n\nAndroid"
        with self.assertRaises(ValueError):
            self.sync()
        self.assert_no_writes()

    def test_duplicate_across_pages_blocks_even_a_bound_number(self):
        self.issue["title"] = "[QA-0000000000000001] TC-DSC-002-A failed on Android"
        self.pages = [[self.issue] + [{"title": "Other"}] * 99, [dict(self.issue, number=13)]]
        for action in (lambda: gh.find_issue(self.defect["key"]),
                       lambda: gh.issue_number(self.defect), self.sync):
            with self.assertRaisesRegex(ValueError, "Duplicate"):
                action()
        self.assert_no_writes()

    def test_generated_and_manual_issue_for_same_failure_conflict(self):
        self.pages[0].append(dict(self.issue, number=13,
                                  title="[QA-0000000000000001] TC-DSC-002-A failed on Android"))
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            gh.issue_number(self.defect)
        self.assert_no_writes()

    def test_generated_issue_links_only_to_private_run_and_can_be_recovered(self):
        self.current.clear()
        self.current[self.defect["ref"]] = dict(fullDatabaseId=12345,
            fields={"Kind": "Run", "Run": self.defect["ref"]})
        self.pages = [[]]
        self.defect["number"] = None
        self.assertEqual(gh.issue_number(self.defect), 12)
        method, path, payload = self.writes.pop()
        self.assertEqual((method, path), ("POST", f"repos/{gh.REPO}/issues"))
        self.assertIn(f"{gh.URL}?pane=issue&itemId=12345", payload["body"])
        self.assertNotIn(self.defect["variant"], str(payload))
        self.issue.update(title=payload["title"], body=payload["body"])
        self.pages = [[self.issue]]
        self.assertEqual(gh.issue_number(self.defect), 12)
        for token in ("Android", "RUN-0123456789abcdef", "TC-DSC-002-A"):
            self.issue["body"] = payload["body"].replace(token, "other")
            with self.subTest(token=token), self.assertRaises(ValueError):
                self.sync()
        self.issue["body"] = payload["body"]
        self.assert_no_writes()
        self.sync()
        self.graph.assert_called_once()
        self.update.assert_called_once()

    def test_issue_changed_between_confirmation_and_board_update(self):
        self.assertEqual(gh.issue_number(self.defect), 12)
        self.pages = [[deepcopy(self.issue)]]
        original = deepcopy(self.issue)
        for changes in ({"pull_request": {}}, {"labels": []}, {"repository_url": "another-repo"},
                        {"number": 13}, {"node_id": "different"}, {"body": "Unrelated issue"},
                        {"title": "[QA-1111111111111111] Another defect"}):
            self.issue = dict(original, **changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.sync()
        self.assert_no_writes()

    def test_conflicting_board_fields_or_requested_fields_block_sync(self):
        for field in ("Case", "Platform", "Run", "Kind", "Gate"):
            with self.subTest(field=field):
                self.card["fields"] = {field: "different"}
                with self.assertRaises(ValueError):
                    gh.issue_number(self.defect)
                with self.assertRaises(ValueError):
                    self.sync()
                self.card["fields"] = {}
                with self.assertRaises(ValueError):
                    self.sync(**{field: "different"})
        with self.assertRaises(ValueError):
            self.sync(Status="Closed")
        with self.assertRaises(ValueError):
            self.sync(number=13)
        self.assert_no_writes()

    def test_archived_or_duplicate_board_card_prevents_writes(self):
        self.card["isArchived"] = True
        with self.assertRaises(ValueError):
            self.sync()
        self.card["isArchived"] = False
        self.current["#99"] = {"content": {"title": "[QA-0000000000000001] Other"}}
        with self.assertRaises(ValueError):
            self.sync()
        self.assert_no_writes()

    def test_changed_form_after_board_update_prevents_close(self):
        self.defect["status"] = "Closed"
        self.update.side_effect = lambda *_: self.issue.update(body="Changed after lookup")
        with self.assertRaises(ValueError):
            self.sync()
        self.update.assert_called_once()
        self.assertEqual(self.writes, [])

    def test_only_explicit_transitions_reopen_or_close_matched_issues(self):
        self.issue["state"] = "closed"
        with self.assertRaises(ValueError):
            self.sync()
        self.assert_no_writes()
        self.defect["status"] = "Reopened"
        self.sync()
        self.issue["state"] = "open"
        self.defect["status"] = "Closed"
        self.sync()
        self.assertEqual(self.writes, [("PATCH", f"repos/{gh.REPO}/issues/12", {"state": state})
                                       for state in ("open", "closed")])
