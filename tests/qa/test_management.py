"""End-to-end private QA cycles. No actual GitHub mutations or shared databases."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from scripts import qa_runs as runs, qa_defects as bugs, qa_github as gh, qa_evidence as evidence

CASE="TC-APP-003-A"
FIX="b"*40
EARLY="2026-01-01T00:00:00Z"


class WorkspaceTest(unittest.TestCase):
    def setUp(self):
        tmp=TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)/"cycles"
        self.start("initial","a"*40)

    def start(self, run_id, build=FIX, platform="Web"):
        runs.start(self.root,run_id,build,"integration",platform,"desktop-light")

    def record(self, run_id, result, *, utc=None):
        runs.record_many(self.root,run_id,[dict(case_id=CASE,result=result,actual="restricted actual",
             evidence="restricted proof",tester="qa",issue="triage-identifier" if result=="Fail" else "",utc=utc)])

    def confirm(self):
        return bugs.confirm(self.root,"initial",CASE,"S2","P0")

    def ready(self):
        self.record("initial","Fail")
        key=self.confirm()["key"]
        for status in ("In Progress","In Review"):
            bugs.advance(self.root,key,status)
        bugs.advance(self.root,key,"Ready for Retest",fix=FIX,implementer="developer",pr=21)
        self.start("fixed")
        return key

    def test_deduplicate_and_sync_only_validated_metadata(self):
        with self.assertRaises(ValueError):
            self.confirm()
        self.record("initial","Fail")
        d=self.confirm()
        self.assertEqual(d,self.confirm())
        self.assertEqual(len(bugs.listing(self.root)),1)
        with patch.object(gh,"issue_number",return_value=12), patch.object(gh,"track_issue",return_value=gh.BASE+"/issues/12") as tracker:
            bugs.sync(self.root,d["key"])
            self.assertEqual(tracker.call_args.args[0],12)
            self.assertNotIn("restricted",str(tracker.call_args))
        self.assertEqual(bugs.listing(self.root)[0]["url"],gh.BASE+"/issues/12")
        with self.assertRaises(ValueError):
            bugs.advance(self.root,d["key"],"Closed")

    def test_verification_requires_fresh_independent_same_variant_fix(self):
        key=self.ready()
        def verify(run,reviewer):
            bugs.advance(self.root,key,"Verified",retest=run,reviewer=reviewer)
        self.start("other",platform="iPhone")
        self.record("other","Pass")
        self.record("fixed","Pass",utc=EARLY)
        with self.assertRaises(ValueError):verify("other","reviewer")
        with self.assertRaises(ValueError):verify("fixed","reviewer")
        self.record("fixed","Pass")
        with self.assertRaises(ValueError):verify("fixed"," DEVELOPER ")
        verify("fixed","reviewer")
        self.record("fixed","Pass")
        with self.assertRaises(ValueError):bugs.advance(self.root,key,"Closed")
        verify("fixed","reviewer")
        bugs.advance(self.root,key,"Closed")
        self.assertEqual(bugs.listing(self.root)[0]["status"],"Closed")
        self.record("fixed","Fail")
        bugs.advance(self.root,key,"Reopened",retest="fixed")
        self.assertEqual(bugs.listing(self.root)[0]["status"],"Reopened")

    def test_flaky_retest_does_not_allow_closure(self):
        key=self.ready()
        self.record("fixed","Fail")
        self.record("fixed","Pass")
        with self.assertRaises(ValueError):
            bugs.advance(self.root,key,"Verified",retest="fixed",reviewer="reviewer")
        self.assertIn(CASE,runs.regression(self.root,"fixed",[]))

    def test_same_report_is_idempotent_and_private(self):
        xml=self.root/"results.xml"
        xml.write_text(f'<testsuite><testcase name="{CASE} private data"><failure>DO-NOT-SHARE</failure></testcase>'
                       '<testcase name="unmapped"><skipped/></testcase></testsuite>')
        for _ in range(2):
            values=evidence.collect(self.root,"initial","junit",[xml])
            self.assertEqual(values,dict(total=2,unmapped=1,failed=1,blocked=0,skipped=1))
        self.assertEqual(len(runs.history(self.root,"initial")),1)
        self.assertFalse("DO-NOT-SHARE" in json.dumps(list(evidence.reports(self.root,"initial"))))
        xml.write_text(f'<testsuite><testcase name="{CASE} different identity"/></testsuite>')
        with self.assertRaises(ValueError):
            evidence.collect(self.root,"initial","junit",[xml])
        self.assertEqual(runs.history(self.root,"initial")[0]["Result"],"Fail")

    def test_dashboard_escapes_untrusted_text_and_separates_attempts(self):
        self.record("initial","Fail")
        self.record("initial","Pass")
        data=evidence.model(self.root,[])
        self.assertEqual(len(data["gates"]),16)
        self.assertEqual(data["controls"],26)
        row=next(r for r in data["runs"][0]["rows"] if r["case"]==CASE)
        self.assertTrue(row["everFailed"])
        self.assertEqual(row["attempts"],2)
        data["runs"][0]["variant"]="</script><img src=x>"
        path=evidence.dashboard(data,self.root/"dashboard.html")
        html=path.read_text()
        self.assertNotIn("restricted actual",html)
        self.assertNotIn("</script><img",html)
        self.assertNotIn("__QA_DATA__",html)
        self.assertEqual(path.stat().st_mode & 0o077,0)

    def test_remote_requires_private_repository_and_both_boards(self):
        for field in ("repository","qa","ready"):
            data={"repository":{"id":gh.REPO_ID,"isPrivate":field!="repository","hasIssuesEnabled":True},
                  "user":{k:{"id":i,"public":k==field,"closed":False,"fields":{"nodes":[]},"views":{"nodes":[]}}
                          for k,i in (("qa",gh.BOARD),("ready",gh.READINESS))}}
            with patch.object(gh,"gql",return_value=data),patch.object(gh,"api") as remote:
                with self.assertRaises(ValueError):
                    evidence.publish(self.root,"initial")
                remote.assert_not_called()

    def test_readiness_sync_never_changes_approval_or_shares_observations(self):
        self.record("initial","Fail")
        qa={}
        ready={g["id"]:{"fullDatabaseId":"20","content":{"title":f"[{g['id']}] Control"},"fields":{"Status":"Blocked"}}
               for g in evidence.gate_rows()}
        def draft(board,current,key,headline,body,values):
            self.assertNotIn("restricted",str((values,headline,body)))
            current[key]={"fields":values}
            return "20"
        def update(board,item,values):
            self.assertEqual(list(values),["QA evidence"])
            item["fields"].update(values)
        with patch.object(gh,"inspect",return_value={"qa":qa,"ready":ready}),patch.object(gh,"inventory",side_effect=lambda b:b),\
             patch.object(gh,"draft",side_effect=draft),patch.object(gh,"update",side_effect=update),patch.object(evidence.time,"sleep"):
            with patch("builtins.print"):
                evidence.publish(self.root,"initial")
        self.assertEqual(qa["GAT-005"]["fields"]["Outcome"],"Failed")
        self.assertEqual(len(qa),17)
        self.assertTrue(all(r["fields"]["Status"]=="Blocked" for r in ready.values()))
