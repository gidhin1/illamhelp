"""Private automation intake and offline projections. Runner prose never leaves the report."""
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import tempfile
import time

from scripts import qa_catalogue as catalogue, qa_runs as runs, qa_results, qa_github as gh

ROOT = catalogue.ROOT / "reports/qa/cycles"
OUTPUT = ROOT.parent / "private"
PARSER = ("junit", "vitest", "playwright")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write(path, data):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.parent.is_symlink() or path.is_symlink():
        raise ValueError("Unsafe private output path")
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(data.encode())
    os.replace(f.name, path)


def reports(root, run_id):
    directory = runs._path(root, run_id) / "automation"
    if directory.is_symlink():
        raise ValueError("Unsafe automation directory")
    for file in sorted(directory.glob("*.json")):
        yield from json.loads(runs._read(file))


def collect(root, run_id, fmt, paths):
    """Import observations only by explicit case name. Preserve runner attempts and skips separately."""
    folder = runs._path(root, run_id)
    directory = folder / "automation"
    if directory.is_symlink():
        raise ValueError("Unsafe automation directory")
    directory.mkdir(exist_ok=True, mode=0o700)
    with runs._lock(directory):
        meta = runs.load(root, run_id)
        case_ids = {r["Case"] for r in meta["rows"]}
        seen = {r["Evidence"] for r in runs.history(root, run_id)}
        known = {r["case"]: r["fingerprint"] for r in reports(root, run_id) if r["case"]}
        for path in paths:
            if path.is_symlink() or not path.is_file() or path.stat().st_size > qa_results.MAX_BYTES:
                raise ValueError("Unsafe report input")
            signature = digest(path.read_bytes())
            manifest = directory / (fmt + "-" + signature + ".json")
            if manifest.exists():
                continue
            results = qa_results.parse(path, fmt, case_ids)
            if digest(path.read_bytes()) != signature:
                raise ValueError("Report changed during import")
            batch = []
            for n, row in enumerate(results):
                case = row["case"]
                if not case:
                    continue
                if known.setdefault(case, row["fingerprint"]) != row["fingerprint"]:
                    raise ValueError(f"Multiple test identities for {case}. Use separate runs per platform and variant.")
                proof = f"{fmt}:sha256:{signature}:{n}"
                if row["result"] == "Not run" or proof in seen:
                    continue
                batch.append(dict(case_id=case, result=row["result"], actual=row["name"]+" "+row["result"],
                                  evidence=proof, tester="automation", issue="" if row["result"]=="Pass"
                                  else "triage-"+row["fingerprint"][:16]))
            if batch:
                runs.record_many(root, run_id, batch)
            write(manifest, json.dumps(results))
    return automation(root, run_id)


def automation(root, run_id):
    results = list(reports(root, run_id))
    return {"total": len(results), "unmapped": sum(not r["case"] for r in results),
            "failed": sum(r["result"]=="Fail" for r in results),
            "skipped": sum(r["result"]=="Not run" for r in results),
            "blocked": sum(r["result"]=="Blocked" for r in results)}


def project_run(root, run_id):
    meta = runs.load(root, run_id)
    history = runs.history(root, run_id)
    attempts = Counter((r["Case"],r["Variant"]) for r in history)
    failed = {(r["Case"],r["Variant"]) for r in history if r["Result"] == "Fail"}
    cards = []
    for row in meta["rows"]:
        key = row["Case"], row["Variant"]
        cards.append(dict(case=key[0], requirement=key[0][3:10], gate=row["Gate"], stage=row["Stage"],
                          technique=row["Technique"], variant=key[1], result=row["Result"],
                          automated=row["Tester"]=="automation", attempts=attempts[key], everFailed=key in failed))
    return {**{k:meta[k] for k in ("id","build","environment","platform","variant","created","catalogue")},
            "rows":cards, "automation":automation(root,run_id)}


def summary(rows):
    counts = Counter(r["result"] for r in rows)
    signal = ("Failed" if counts["Fail"] else "Blocked" if counts["Blocked"] else
              "Not run" if counts["Not run"] == len(rows) else "Partial" if counts["Not run"] else "Review needed")
    text = (f"{counts['Pass']} pass · {counts['Fail']} fail · {counts['Blocked']} blocked · "
            f"{counts['Excluded']} excluded · {counts['Not run']} unrun · "
            f"{sum(r['automated'] for r in rows)} automated")
    return signal, text


def signals(root, run_id):
    """Group failed or interrupted attempts, including those with no TC mapping."""
    groups = {}
    platform = runs._metadata(runs._path(root,run_id))["platform"]
    for meta in runs.list_runs(root):
        if meta["platform"] != platform:
            continue
        for row in reports(root, meta["id"]):
            if row["result"] not in ("Fail", "Blocked"):
                continue
            key = row["fingerprint"]
            hit = groups.setdefault(key, {"case":row["case"], "signature":key[:16],
                                          "runs":set(),"attempts":0})
            hit["runs"].add(meta["id"])
            hit["attempts"] += 1
    return [{**item, "runs":sorted(item["runs"])} for item in groups.values() if run_id in item["runs"]]


def gate_rows():
    req = catalogue.read_rows(catalogue.BRD.glob("*.md"))
    return [dict(id=k, owner=r.cells[1].split(" · ")[-1], priority=r.cells[1].split(" · ")[0],
                 status="Open") for k,r in sorted(req.items()) if k.startswith("GAT-")]


def model(root, defects):
    history = sorted(runs.list_runs(root), key=lambda r:(r["created"], r["id"]))
    if not history:
        raise ValueError("Start a QA cycle first")
    return {"generated":datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "project":gh.URL, "runs":[project_run(root,r["id"]) for r in history],
            "defects":defects, "gates":gate_rows(),
            "controls":sum(1 for k in catalogue.read_rows(catalogue.BRD.glob("*.md")) if catalogue.CONTROL.fullmatch(k))}


def dashboard(data, target):
    template = (Path(__file__).parent / "qa_dashboard.html").read_text(encoding="utf-8")
    if template.count("__QA_DATA__") != 1:
        raise ValueError("Dashboard data slot missing")
    payload = json.dumps(data,ensure_ascii=True).replace("<",r"\u003c").replace(">",r"\u003e").replace("&",r"\u0026")
    write(target,template.replace("__QA_DATA__",payload))
    return target


def reference(run):
    return "RUN-" + digest(json.dumps([run[k] for k in ("id","build","environment","platform","variant","catalogue")]).encode())[:16]


def publish(root, run_id):
    """Update aggregate evidence only. No free-form observations or release approvals."""
    run = project_run(root, run_id)
    if run["platform"] not in gh.PLATFORMS:
        raise ValueError("Unknown platform")
    if run["catalogue"] != runs._catalogue()[1]:
        raise ValueError("Refresh with the reviewed catalogue before syncing")
    boards = gh.inspect()
    board = boards["qa"]
    current = gh.inventory(board)
    ready = gh.inventory(boards["ready"])
    gates = gate_rows()
    if any(g["id"] not in ready for g in gates):
        raise ValueError("Readiness gate missing")
    key = reference(run)
    outcome, counts = summary(run["rows"])
    stats = run["automation"]
    retries = sum(r["everFailed"] and r["result"]!="Fail" for r in run["rows"])
    if stats["failed"] or retries:
        outcome="Failed"
    elif stats["blocked"] and outcome!="Failed":
        outcome="Blocked"
    details = (f"Private run reference {key}. {run['platform']} · created {run['created'][:10]}.\n\n"
               "The Evidence summary field reflects the last explicit sync. Use the local QA report for case and variant details. "
               "Skipped or unmapped results do not establish coverage. Release requires independent approval.")
    values = {"Kind":"Run","Platform":run["platform"],"Run":key,"Outcome":outcome,
              "Evidence summary":(f"{counts} · {stats['unmapped']} unmapped · {stats['skipped']} skipped"
                                   f" · {stats['failed']} runner failures · {stats['blocked']} interruptions"
                                   f" · {retries} prior failures")}
    item_id = gh.draft(board,current,key,run["platform"]+" · "+run["created"][:10],details,values)
    print(gh.URL+"?pane=issue&itemId="+str(item_id),flush=True)
    fields = {key:values}
    for gate in gates:
        g = gate["id"]
        rows = [r for r in run["rows"] if r["gate"]==g]
        outcome, text = summary(rows)
        target = ready[g]["fullDatabaseId"]
        link = f"https://github.com/users/gidhin1/projects/1?pane=issue&itemId={target}"
        note = ("Selected run only. Check build, platform, missing variants and exclusions in the private dashboard. "
                "The gate owner decides whether to release.\n\n"+f"[Readiness gate]({link})")
        headline = ready[g]["content"]["title"].split("] ",1)[1]
        values = {"Kind":"Gate","Gate":g,"Run":key,"Platform":run["platform"],"Priority":gate["priority"][:2],
                  "Outcome":outcome,"Evidence summary":text}
        gh.draft(board,current,g,headline,note,values)
        gh.update(boards["ready"],ready[g],{"QA evidence":f"{key} · {text}"})
        fields[g]=values
    time.sleep(5)
    latest, linked = gh.inventory(board), gh.inventory(boards["ready"])
    for k, values in fields.items():
        if any(latest.get(k,{}).get("fields",{}).get(f)!=v for f,v in values.items()):
            raise ValueError("Review saved metadata for "+k)
        if k != key and linked[k]["fields"].get("QA evidence")!=f"{key} · {values['Evidence summary']}":
            raise ValueError("Review saved readiness summary for "+k)
    print("Verified aggregate run and",len(gates),"gate summaries. No approval changed.")



def _ci_identity(run_id, build):
    import re
    if (not isinstance(run_id, str) or not re.fullmatch(r"ci-[1-9][0-9]{0,19}-[1-9][0-9]{0,19}", run_id)
            or not isinstance(build, str) or not re.fullmatch("[a-f0-9]{40}", build)):
        raise ValueError("Invalid CI identifiers")


def _check_ci(data, cases, catalogue_hash):
    """The artifact may contain only the fields emitted by this private workflow."""
    import re
    if not isinstance(data, dict) or set(data) != {"run", "build", "utc", "catalogue", "stats", "observations"}:
        raise ValueError("Invalid CI summary")
    _ci_identity(data["run"], data["build"])
    if data["catalogue"] != catalogue_hash:
        raise ValueError("CI catalogue mismatch")
    try:
        utc = data["utc"]
        if not isinstance(utc, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", utc):
            raise ValueError
        datetime.strptime(utc, "%Y-%m-%dT%H:%M:%SZ")
    except ValueError:
        raise ValueError("Invalid CI observation time") from None

    rows = data["observations"]
    if not isinstance(rows, list) or not 0 < len(rows) <= qa_results.MAX_ATTEMPTS:
        raise ValueError("Expected a nonempty bounded CI report")
    identities, owners = {}, {}
    attempts, results = Counter(), Counter()
    for row in rows:
        if not isinstance(row, dict) or set(row) != {"case", "result", "attempt", "fingerprint"}:
            raise ValueError("Invalid CI observation fields")
        case, result, number, token = row["case"], row["result"], row["attempt"], row["fingerprint"]
        if ((case is not None and (not isinstance(case, str) or case not in cases))
                or result not in ("Pass", "Fail", "Blocked", "Not run")
                or not isinstance(token, str) or not re.fullmatch("[a-f0-9]{64}", token)):
            raise ValueError("Invalid CI observation")
        if owners.setdefault(token, case) != case or (case and identities.setdefault(case, token) != token):
            raise ValueError("Conflicting CI test identities")
        attempts[token] += 1
        if type(number) is not int or number != attempts[token]:
            raise ValueError("Missing, duplicate or reordered CI attempt")
        results[result] += 1

    expected = dict(total=len(rows), unmapped=sum(r["case"] is None for r in rows),
                    failed=results["Fail"], skipped=results["Not run"], blocked=results["Blocked"])
    stats = data["stats"]
    if not isinstance(stats, dict) or any(type(v) is not int for v in stats.values()) or stats != expected:
        raise ValueError("Incorrect CI summary totals")


def ci(root, *, project=catalogue.ROOT, output=OUTPUT):
    """One private export for the exact GitHub run attempt. Do not export raw runner text."""
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_bytes())
    repo = event.get("repository") or {}
    source = (((event.get("pull_request") or {}).get("head") or {}).get("repo") or {})
    if (repo.get("private") is not True or repo.get("full_name") != gh.REPO
            or repo.get("visibility", "private") != "private" or repo.get("fork", False) is not False
            or ("pull_request" in event and source.get("full_name") != gh.REPO)):
        raise ValueError("Only same-repository private CI may collect QA results")
    include_api = os.environ.get("QA_INCLUDE_API", "true")
    if include_api not in {"true", "false"} or (include_api == "false" and
            (os.environ.get("GITHUB_EVENT_NAME") != "pull_request" or "pull_request" not in event)):
        raise ValueError("Only a client pull request may omit API evidence")
    run_id = "ci-" + os.environ["GITHUB_RUN_ID"] + "-" + os.environ["GITHUB_RUN_ATTEMPT"]
    build = os.environ["GITHUB_SHA"]
    _ci_identity(run_id, build)
    runs.start(root, run_id, build, "github", "Cross-platform", "ci")
    xml = sorted((project / "api-java/target/surefire-reports").glob("TEST-*.xml"))
    shared = output / "shared.json"
    if include_api == "true" and xml:
        collect(root, run_id, "junit", xml)
    if shared.is_file():
        collect(root, run_id, "vitest", [shared])
    meta = runs.load(root, run_id)
    observations = [{k:r[k] for k in ("fingerprint", "case", "result", "attempt")} for r in reports(root, run_id)]
    stats = automation(root, run_id)
    info = dict(run=run_id, build=build, catalogue=meta["catalogue"], observations=observations,
                utc=meta["created"], stats=stats)
    _check_ci(info, {r["Case"] for r in meta["rows"]}, meta["catalogue"])
    write(output / "ci-summary.json", json.dumps(info, sort_keys=True))
    if (include_api == "true" and not xml) or not shared.is_file():
        raise ValueError("Missing private Vitest or Surefire report. Partial results retained.")
    if stats["failed"] or stats["blocked"]:
        raise ValueError("Automation reported a failure or interruption. Review the private cycle.")
    return stats


def receive(root, path):
    """Check trusted private CI output before writing anything to the local run."""
    if path.stat().st_size > qa_results.MAX_BYTES:
        raise ValueError("Oversized CI report")
    raw = runs._read(path)
    if len(raw) > qa_results.MAX_BYTES:
        raise ValueError("Oversized CI report")
    try:
        data = json.loads(raw.decode("utf-8"), object_pairs_hook=qa_results._unique,
                          parse_constant=qa_results._invalid_constant)
    except (ValueError, RecursionError):
        raise ValueError("Malformed CI report") from None
    cases, catalogue_hash = runs._catalogue()
    _check_ci(data, cases, catalogue_hash)
    signature = digest(raw)
    run_id, build, utc = data["run"], data["build"], data["utc"]
    attempts = []
    for i, row in enumerate(data["observations"]):
        case, result = row["case"], row["result"]
        if case and result != "Not run":
            attempts.append(dict(case_id=case, result=result, actual="CI " + result, tester="automation",
                                 issue="" if result == "Pass" else "triage-" + row["fingerprint"][:16],
                                 evidence=f"ci:sha256:{signature}:{i}", utc=utc))

    folder = runs._path(root, run_id)
    if not folder.exists():
        runs.start(root, run_id, build, "github", "Cross-platform", "ci", created=utc)
    directory = folder / "automation"
    if directory.is_symlink():
        raise ValueError("Unsafe automation directory")
    directory.mkdir(exist_ok=True, mode=0o700)
    with runs._lock(directory):
        target = directory / ("ci-" + signature + ".json")
        meta = runs.load(root, run_id)
        scope = dict(build=build, created=utc, environment="github", platform="Cross-platform",
                     variant="ci", catalogue=catalogue_hash)
        if any(meta[k] != v for k, v in scope.items()) or any(f != target for f in directory.glob("*.json")):
            raise ValueError("Conflicting intake for this CI attempt")
        manifest = json.dumps(data["observations"], sort_keys=True)
        existing = runs.history(root, run_id)
        if existing or target.exists():
            expected = [runs._attempt(meta, cases, **a) for a in attempts]
            if existing != expected:
                raise ValueError("Conflicting CI history")
        if target.exists():
            if runs._read(target) != manifest.encode():
                raise ValueError("Damaged CI manifest")
        else:
            # A previous import may have stopped after the atomic history commit.
            if not existing and attempts:
                runs.record_many(root, run_id, attempts)
            write(target, manifest)
    return automation(root, run_id)
