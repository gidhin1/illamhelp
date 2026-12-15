"""Private confirmation, deduplication and independent retesting of QA failures."""
import json
import re
from datetime import datetime, timezone
from scripts import qa_catalogue as qa, qa_github as gh, qa_runs as runs
from scripts.qa_evidence import digest, reference, write

FLOW = {
    "Confirmed": ["In Progress"], "In Progress": ["In Review"],
    "In Review": ["In Progress", "Ready for Retest"],
    "Ready for Retest": ["Verified","Reopened"],
    "Verified": ["Closed","Reopened","Verified"], "Closed": ["Reopened"], "Reopened": ["In Progress"]
}


def ledger(root):
    path = root / "defects.json"
    return json.loads(runs._read(path)) if path.exists() else {}


def listing(root):
    return [{k:d.get(k,"") for k in ("key","case","run","severity","priority","status","platform","url")}
            for d in ledger(root).values()]


def observation(root, run_id, case, variant):
    run = runs.load(root, run_id)
    row = next((r for r in run["rows"] if r["Case"]==case and r["Variant"]==variant), None)
    qa.require(row is not None and row["Result"] in ("Pass","Fail"), "Expected an executed case and variant")
    qa.require(qa.CASE.fullmatch(case) and run["platform"] in gh.PLATFORMS and
               row["Gate"] in gh.FIELDS["Gate"], "Unknown QA dimensions")
    return run, row


def save(root, records, defect, status, **context):
    defect["status"]=status
    defect["events"].append({"status":status,"utc":datetime.now(timezone.utc).isoformat(timespec="seconds"),**context})
    records[defect["key"]]=defect
    write(root/"defects.json",json.dumps(records,indent=2)+"\n")
    return defect


def confirm(root, run_id, case, severity, priority, *, variant=None, symptom="default", number=None):
    run = runs.load(root,run_id)
    variant = variant or run["variant"]
    run, row = observation(root,run_id,case,variant)
    qa.require(row["Result"]=="Fail", "Confirm only a current failed observation")
    qa.require(severity in gh.SEVERITY and priority in gh.PRIORITY,"Specify impact and scheduling priority")
    qa.require(re.fullmatch(r"[a-z0-9-]{1,60}",symptom),"Use a non-sensitive symptom slug")
    data = [case, run["platform"], variant, symptom]
    key = "QA-" + digest(json.dumps(data).encode())[:16]
    with runs._lock(root):
        records = ledger(root)
        if number:
            qa.require(number>0 and all(d["key"]==key or d.get("number")!=number for d in records.values()),
                       "Issue already linked to a different defect")
        if key in records:
            defect = records[key]
            qa.require(not number or defect.get("number") in (None, number),"Conflicting issue binding")
            if defect["status"] in ("Closed","Verified","Ready for Retest"):
                raise ValueError(f"Use a failed retest to reopen {key}")
            if number and not defect.get("number"):
                qa.require(defect["run"]==run_id,"Bind the original failure to the issue")
                defect["number"]=number
                write(root/"defects.json",json.dumps(records,indent=2)+"\n")
            if any(e.get("run")==run_id for e in defect["events"]):
                return defect
            return save(root,records,defect,defect["status"],run=run_id,observation=row["UTC"])
        defect = dict(key=key,case=case,run=run_id,variant=variant,platform=run["platform"],
                      gate=row["Gate"],severity=severity,priority=priority,ref=reference(run),
                      number=number,events=[])
        return save(root,records,defect,"Confirmed",run=run_id,observation=row["UTC"])


def advance(root, key, status, *, fix=None, pr=None, implementer=None, retest=None, reviewer=None):
    """A linked PR never constitutes a successful retest."""
    with runs._lock(root):
        records=ledger(root)
        qa.require(key in records, "Unknown defect")
        d = records[key]
        qa.require(status in FLOW[d["status"]],"Invalid defect transition")
        info={}
        if status=="Ready for Retest":
            qa.require(fix and re.fullmatch("[0-9a-f]{40}",fix) and implementer and implementer.strip(),
                       "Fix commit and implementer required")
            qa.require(not pr or pr>0,"Invalid pull request")
            qa.require(fix != runs.load(root,d["run"])["build"],"Fix must be a different build")
            info.update(fix=fix, implementer=implementer.strip(),pr=pr)
        if status in ("Verified","Reopened","Closed"):
            change=next(e for e in reversed(d["events"]) if e["status"]=="Ready for Retest")
            initial=runs.load(root,d["run"])
            if status=="Closed":
                retest=d["events"][-1]["retest"]
                reviewer=d["events"][-1]["reviewer"]
            qa.require(retest and retest!=d["run"],"Use a separate retest run")
            run,row=observation(root,retest,d["case"],d["variant"])
            qa.require(run["platform"]==initial["platform"] and run["environment"]==initial["environment"]
                       and run["build"]==change["fix"],"Retest the affected platform and environment on the exact fix commit")
            observed=datetime.strptime(row["UTC"],"%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
            qa.require(datetime.fromisoformat(change["utc"]) <= observed <= datetime.now(timezone.utc),
                       "Retest evidence must be recorded after the fix is ready")
            attempts=[x for x in runs.history(root,retest) if x["Case"]==d["case"] and x["Variant"]==d["variant"]]
            proof=digest(json.dumps(attempts,sort_keys=True).encode())
            if status=="Closed":
                qa.require(proof==d["events"][-1]["proof"],"Retest changed since verification. Review again.")
            if status=="Reopened":
                qa.require(not any(e.get("proof")==proof for e in d["events"]),"Already processed this retest")
                qa.require(row["Result"]=="Fail","Reopening requires failed evidence")
            else:
                qa.require(run["build"]==change["fix"] and row["Result"]=="Pass",
                           "Pass the affected variant on the exact fix commit")
                qa.require(reviewer and reviewer.strip() and reviewer.strip().casefold()!=change["implementer"].casefold(),
                           "Reviewer must be independent of the implementer")
                qa.require(not any(x["Result"]=="Fail" for x in attempts),
                           "Retest includes a failed attempt. Investigate and run an independent clean cycle.")
            info.update(retest=retest,reviewer=reviewer,observation=row["UTC"],proof=proof)
        return save(root,records,d,status,**info)


def sync(root, key):
    """Explicit, operator-initiated publication. Never send runner output, identities or raw evidence."""
    with runs._lock(root):
        records=ledger(root)
        qa.require(key in records and re.fullmatch("QA-[a-f0-9]{16}",key),"Unknown defect")
        d=records[key]
        qa.require(d["key"]==key and qa.CASE.fullmatch(d["case"]) and re.fullmatch("RUN-[a-f0-9]{16}",d["ref"])
                   and d["gate"] in gh.FIELDS["Gate"] and d["platform"] in gh.PLATFORMS
                   and d["severity"] in gh.SEVERITY and d["priority"] in gh.PRIORITY and d["status"] in FLOW,
                   "Invalid defect metadata")
        number=gh.issue_number(d)
        values={"Kind":"Defect","Run":d["ref"],**{k.title():d[k] for k in
                ("case","severity","priority","gate","platform","status")}}
        last_fix=next((e for e in reversed(d["events"]) if e.get("fix")),None)
        if last_fix:
            qa.require(re.fullmatch("[0-9a-f]{40}",last_fix["fix"]),"Invalid fix")
            values["Evidence summary"]=f"{gh.BASE}/commit/{last_fix['fix']}"
            if last_fix.get("pr"):
                values["Evidence summary"]+=f" · {gh.BASE}/pull/{int(last_fix['pr'])}"
        d["url"]=gh.track_issue(number,values,defect=d)
        d["number"]=number
        write(root/"defects.json",json.dumps(records,indent=2)+"\n")
        return d["url"]
