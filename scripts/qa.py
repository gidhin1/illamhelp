"""Private QA workspace. All commands except explicit GitHub sync and setup work offline."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys

if __package__ in (None, ""):
    sys.path.insert(0,str(Path(__file__).resolve().parents[1]))

from scripts import qa_runs as runs, qa_defects as bugs, qa_evidence as evidence, qa_github as github


def parser():
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest="command", required=True)

    def command(name, help_text, *args):
        sub=commands.add_parser(name,help=help_text)
        for arg in args:
            sub.add_argument(arg)
        return sub

    def variant(cmd):
        cmd.add_argument("--variant",help="Default is the cycle variant")

    start=command("start","Freeze the complete catalogue into a new private test run","run")
    start.add_argument("--build",required=True)
    start.add_argument("--environment",required=True)
    start.add_argument("--variant",required=True)
    start.add_argument("--platform",required=True,choices=github.PLATFORMS)
    rec=command("record","Append a single manual observation","run","case")
    rec.add_argument("result",choices=["Pass","Fail","Blocked","Excluded"])
    for name in ["actual","evidence","tester","issue","reviewer"]:
        rec.add_argument("--"+name,default="",required=name in ("actual","evidence","tester"))
    variant(rec)
    command("sheet","Import a copy of a completed manual CSV","run","path")
    collect=command("collect","Import explicit runner observations and count gaps","run")
    collect.add_argument("format",choices=evidence.PARSER)
    collect.add_argument("reports",nargs="+",type=Path)
    command("history","List attempts without raw observations or tester identities","run")
    command("signals","Find repeated automation failures, including unmapped attempts","run")
    command("reference","Print the private run reference for a defect form","run")
    suite=command("regression","Select affected, failed, blocked and retried cases","run")
    suite.add_argument("--since",help="Local Git revision to compare with this checkout")
    command("dashboard","Generate a private offline QA dashboard")
    command("ci","Collect private CI results and generate a sanitized summary")
    command("receive","Add a downloaded private CI summary to local history","path")
    command("setup","Verify and provision metadata on both existing private boards")
    command("publish","Sync one run and its aggregate gate counts to the private boards","run")
    defect=command("confirm","Confirm a failed observation in the private defect register","run","case")
    defect.add_argument("--severity",required=True,choices=github.SEVERITY)
    defect.add_argument("--priority",required=True,choices=github.PRIORITY)
    defect.add_argument("--symptom",default="default")
    defect.add_argument("--issue",type=int,help="Link an existing private qa-defect issue")
    variant(defect)
    advance=command("move","Record a defect transition with verification checks","key")
    advance.add_argument("status",choices=bugs.FLOW)
    for name in ["fix","implementer","retest","reviewer"]:
        advance.add_argument("--"+name)
    advance.add_argument("--pr",type=int)
    command("sync-defect","Create or reconcile one confirmed private issue and its board card","key")
    return cli


def execute(a,root):
    cmd=a.command
    if cmd=="start":
        return runs.start(root,a.run,a.build,a.environment,a.platform,a.variant)
    if cmd=="record":
        runs.record(root,a.run,a.case,a.result,a.actual,a.evidence,a.tester,a.issue,a.reviewer,a.variant)
        return "Observation recorded"
    if cmd=="sheet":
        return runs.import_sheet(root,a.run,Path(a.path))
    if cmd=="collect":
        return evidence.collect(root,a.run,a.format,a.reports)
    if cmd=="signals":
        return evidence.signals(root,a.run)
    if cmd=="reference":
        return evidence.reference(runs.load(root,a.run))
    if cmd=="history":
        return [{k:row[k] for k in ("Case","Variant","UTC","Result")} for row in runs.history(root,a.run)]
    if cmd=="regression":
        changed=[]
        if a.since:
            base=subprocess.check_output(["git","rev-parse","--verify","--end-of-options",a.since+"^{commit}"],
                                         cwd=evidence.catalogue.ROOT,text=True).strip()
            changed=subprocess.check_output(["git","diff","--name-only","--no-renames","-z",base,"--"],
                                            cwd=evidence.catalogue.ROOT,text=True).split("\0")[:-1]
        selected=runs.regression(root,a.run,changed)
        path=runs._path(root,a.run)/"regression.txt"
        evidence.write(path,"".join(case+"\n" for case in selected))
        return f"{len(selected)} regression cases in {path}"
    if cmd=="dashboard":
        data=evidence.model(root,bugs.listing(root))
        return evidence.dashboard(data,evidence.OUTPUT/"dashboard.html")
    if cmd=="ci":
        return evidence.ci(root)
    if cmd=="receive":
        return evidence.receive(root,Path(a.path))
    if cmd=="confirm":
        return bugs.confirm(root,a.run,a.case,a.severity,a.priority,variant=a.variant,
                            symptom=a.symptom,number=a.issue)["key"]
    if cmd=="move":
        return bugs.advance(root,a.key,a.status,fix=a.fix,pr=a.pr,implementer=a.implementer,
                            retest=a.retest,reviewer=a.reviewer)["status"]
    if cmd=="setup":
        return github.setup()
    if cmd=="publish":
        return evidence.publish(root,a.run)
    if cmd=="sync-defect":
        return bugs.sync(root,a.key)


if __name__=="__main__":
    os.umask(0o077)
    try:
        answer=execute(parser().parse_args(),evidence.ROOT)
        if answer is not None:
            print(json.dumps(answer,indent=2) if isinstance(answer,(list,dict)) else answer)
    except (ValueError,OSError,subprocess.SubprocessError,KeyError) as error:
        sys.exit(str(error))
