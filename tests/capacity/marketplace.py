"""Measure the local Helm deployment. Run from the repository root in a fresh illamhelp-p16-fixture kind cluster."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import math
from pathlib import Path
import random
import re
import subprocess
import sys
import time
import uuid

HERE = Path(__file__).resolve().parent
POD = "marketplace-load"
CLUSTER = "illamhelp-p16-fixture"
DATABASE = "illamhelp"
VIDEO = Path("tests/playwright/fixtures/sample-video-640x360.mp4")
MIX = ["discover"] * 7 + ["people"] * 4 + ["apply"] * 2 + ["booking", "contact", "identity"] + ["media"] * 4
PHASES = [("first", 2, 20), ("warm", 2, 20), ("burst", 12, 20), ("soak", 4, 180), ("one-replica", 4, 60)]


def run(args, data=None, timeout=240):
    return subprocess.check_output(args, input=data, timeout=timeout)


def kubectl(*args, data=None, timeout=240):
    return run(["kubectl", "--context", "kind-" + CLUSTER, "-n", "illamhelp", *args], data, timeout)


def sql(statement, *settings):
    return kubectl("exec", "-i", "illamhelp-postgres-0", "--", "psql", "-XqAt", "-v", "ON_ERROR_STOP=1",
                   "-U", "postgres", "-d", DATABASE, *settings, data=statement.encode()).decode().strip()


def member_driver(action, payload):
    output = kubectl("exec", "-i", POD, "--", "node", "/tmp/member-load.mjs", action,
                     data=json.dumps(payload).encode(), timeout=360)
    return json.loads(output)


def identifier(label):
    return str(uuid.uuid5(uuid.NAMESPACE_OID, "illamhelp-capacity/" + label))


def schedule(seed, hot, phases):
    rng = random.Random(seed)
    ordinal = 0
    schedules = []
    renewals = 0
    contacts = 0
    for label, rate, seconds in phases:
        jobs = []
        while len(jobs) < rate * seconds:
            block = MIX.copy()
            rng.shuffle(block)
            for action in block:
                actor = rng.randrange(8)
                if action == "identity":
                    actor = renewals % 8
                    renewals += 1
                work = dict(n=ordinal, action=action, actor=actor, atMs=len(jobs)*1000/rate,
                            area="Pune" if rng.randrange(100) < hot else "Kochi")
                if action in ("apply", "booking", "contact"):
                    work["target"] = identifier(f"{seed}/{ordinal}")
                    # Unique grantees keep successful grants independent of earlier requests.
                    if action == "contact":
                        contacts += 1
                        work["peer"] = contacts
                elif action in ("discover", "people"):
                    work.update(sort=rng.choice(["recommended", "newest"]), next=rng.randrange(4) == 0)
                jobs.append(work)
                ordinal += 1
                if len(jobs) == rate * seconds:
                    break
        schedules.append((label, rate, seconds, jobs))
    return schedules


def seed_database(args, members, schedules, video):
    values = []
    for _, _, _, jobs in schedules:
        for job in jobs:
            if "target" not in job:
                continue
            actor = str(uuid.UUID(members[job["actor"]]))
            peer = job.get("peer", 1)
            values.append(f"({job['n']},'{job['action']}','{actor}','{job['target']}',md5('load-worker-{peer}')::uuid)")
    media_job = identifier("media")
    statement = (HERE/"seed.sql").read_text().replace("-- WRITE_FIXTURES", "INSERT INTO workload VALUES " + ",".join(values) + ";")
    sql(statement, "-v", f"hot={args.hot_percent}", "-v", f"inventory={args.inventory}", "-v", f"seed={args.seed}",
        "-v", f"active={args.active_percent}", "-v", f"media_job={media_job}", "-v", f"video_bytes={len(video)}",
        "-v", "video_hash=" + hashlib.sha256(video).hexdigest())
    kubectl("exec", "-i", "illamhelp-minio-0", "--", "sh", "-ec",
            'mc alias set fixture http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null; '
            'mc pipe fixture/illamhelp-quarantine/capacity/job.mp4 >/dev/null', data=video)
    return media_job


def snapshot():
    raw = sql("""SELECT json_build_object('wal',pg_wal_lsn_diff(pg_current_wal_lsn(),'0/0'),
       'lockWaiters',(SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock'),
       'pendingEvents',(SELECT count(*) FROM internal_event_outbox WHERE status='pending'),
       'failedEvents',(SELECT count(*) FROM internal_event_outbox WHERE status='failed'),
       'eventAgeSeconds',(SELECT coalesce(extract(epoch FROM now()-min(created_at)),0)
                          FROM internal_event_outbox WHERE status='pending'),
       'commits',xact_commit,'deadlocks',deadlocks) FROM pg_stat_database WHERE datname=current_database();""")
    result = json.loads(raw)
    cpu = kubectl("exec", "illamhelp-postgres-0", "--", "cat", "/sys/fs/cgroup/cpu.stat").decode()
    result["dbCpuUsec"] = int(dict(line.split() for line in cpu.splitlines())["usage_usec"])
    node = json.loads(kubectl("get","--raw","/api/v1/nodes/"+CLUSTER+"-control-plane/proxy/stats/summary"))
    result["pods"] = {pod["podRef"]["name"]: {"cpuNs":pod.get("cpu",{}).get("usageCoreNanoSeconds"),
                     "workingSetBytes":pod.get("memory",{}).get("workingSetBytes")}
                     for pod in node["pods"] if pod["podRef"]["namespace"] == "illamhelp"}
    result["time"] = time.time()
    return result


def restart_postgres():
    pod = "pod/illamhelp-postgres-0"
    before = kubectl("get", pod, "-o", "jsonpath={.metadata.uid}")
    kubectl("delete", pod, "--wait=true")
    until = time.monotonic() + 150
    while time.monotonic() < until:
        try:
            current = json.loads(kubectl("get", pod, "-o", "json"))
            ready = any(c["type"] == "Ready" and c["status"] == "True"
                        for c in current.get("status", {}).get("conditions", []))
            if ready and current["metadata"]["uid"].encode() != before and sql("SELECT 1") == "1":
                return
        except subprocess.CalledProcessError:
            pass  # The StatefulSet may still be creating the replacement.
        time.sleep(1)
    raise RuntimeError("Replacement PostgreSQL pod did not accept a query within 150 seconds")


def percentile(values, fraction):
    return sorted(values)[math.ceil(len(values)*fraction)-1] if values else None


def pod_resource_cost(samples, successes):
    """Integrate sampled working sets; omit pod intervals interrupted by restarts or missing stats."""
    result = {}
    for name in samples[0]["pods"]:
        points = [s["pods"].get(name, {}) for s in samples]
        if any(p.get("cpuNs") is None or p.get("workingSetBytes") is None for p in points):
            continue
        if any(b["cpuNs"] < a["cpuNs"] for a, b in zip(points, points[1:])):
            continue
        cpu = (points[-1]["cpuNs"] - points[0]["cpuNs"]) / 1e9
        gib_seconds = sum((b["time"] - a["time"]) *
                          (a["pods"][name]["workingSetBytes"] + b["pods"][name]["workingSetBytes"]) / (2 * 1024**3)
                          for a, b in zip(samples, samples[1:]))
        result[name] = {"cpuSeconds": cpu, "workingSetGiBSeconds": gib_seconds,
                        "cpuSecondsPer1000Success": 1000 * cpu / successes if successes else None,
                        "workingSetGiBSecondsPer1000Success": 1000 * gib_seconds / successes if successes else None}
    return result


def summarize(rows, seconds, elapsed):
    successful = [row for row in rows if row["outcome"] == "success"]
    latency = [r["elapsedMs"] for r in successful]
    calls = Counter((span["lane"], str(span.get("status", "no_response"))) for row in rows for span in row["calls"])
    return dict(offered=len(rows), dispatched=sum(r["outcome"] != "generator_drop" for r in rows),
                transport={lane:{status:n for (kind,status),n in calls.items() if kind==lane}
                           for lane in sorted({kind for kind,_ in calls})},
                outcomes=dict(Counter(r["outcome"] for r in rows)),
                offeredPerSecond=len(rows)/seconds, completedPerSecond=len(successful)/max(seconds, elapsed/1000),
                successP95Ms=percentile(latency, .95), successP99Ms=percentile(latency, .99),
                dispatchLagP99Ms=percentile([r["lagMs"] for r in rows], .99),
                mediaBytes=sum(r.get("bytes", 0) for r in successful))


def execute_phase(label, rate, seconds, jobs, media_job, range_hash, recommended):
    print(f"Measuring {label}: {rate}/s for {seconds}s", file=sys.stderr, flush=True)
    samples = [snapshot()]
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(member_driver, "measure", dict(jobs=jobs, rate=rate, mediaJob=media_job, rangeHash=range_hash, recommended=recommended))
        while not future.done():
            try:
                future.result(timeout=5)
            except TimeoutError:
                samples.append(snapshot())
        result = future.result()
    samples.append(snapshot())
    rows = result.pop("rows")
    if [(r["n"], r["action"], r["atMs"]) for r in rows] != [(j["n"], j["action"], j["atMs"]) for j in jobs]:
        raise RuntimeError(f"{label} did not account for every scheduled journey")
    interval = samples[-1]["time"] - samples[0]["time"]
    cpu_seconds = (samples[-1]["dbCpuUsec"] - samples[0]["dbCpuUsec"]) / 1e6
    successes = sum(row["outcome"] == "success" for row in rows)
    result.update(dbCpuCores=cpu_seconds/interval, walBytes=samples[-1]["wal"]-samples[0]["wal"],
                  dbCpuSecondsPer1000Success=cpu_seconds*1000/successes if successes else None,
                  podResources=pod_resource_cost(samples, successes),
                  summary=summarize(rows, seconds, result["elapsedMs"]), db=samples,
                  actions={action:summarize([r for r in rows if r["action"] == action], seconds, result["elapsedMs"])
                           for action in set(MIX)}, rows=rows)
    return result


def install_generator():
    deployment = json.loads(kubectl("get", "deployment/illamhelp-app-web", "-o", "json"))
    image = deployment["spec"]["template"]["spec"]["containers"][0]["image"]
    pod = {"apiVersion":"v1","kind":"Pod","metadata":{"name":POD},"spec":{
        "automountServiceAccountToken":False,"restartPolicy":"Never","containers":[{
            "name":"load","image":image,"imagePullPolicy":"IfNotPresent","command":["sleep","86400"],
            "resources":{"requests":{"cpu":"100m","memory":"64Mi"},"limits":{"cpu":"1","memory":"256Mi"}}}]}}
    kubectl("create", "-f", "-", data=json.dumps(pod).encode())
    try:
        kubectl("wait", "pod/"+POD, "--for=condition=Ready", "--timeout=100s")
        files = {"member-load.mjs":HERE/"member-load.mjs","legal.cjs":Path("packages/shared-types/dist/legal.js"),
                 "verify-email.mjs":HERE.parent/"fixtures/verify-email.mjs",
                 "media-client.cjs":Path("packages/media-client/dist/index.js")}
        for name, path in files.items():
            content = path.read_bytes()
            # A stream interrupted by a pod restart must fail before any test account is created.
            digest = hashlib.sha256(content).hexdigest()
            kubectl("cp",str(path),POD+":/tmp/"+name)
            if kubectl("exec",POD,"--","sha256sum","/tmp/"+name).decode().split()[0] != digest:
                raise RuntimeError(f"Generator file transfer failed for {name}")
    except BaseException:
        kubectl("delete","pod",POD,"--ignore-not-found","--wait=false")
        raise


def verify_writes(report, members, schedules):
    successful = {r["n"] for phase in report["phases"].values() for r in phase["rows"] if r["outcome"] == "success"}
    expected = Counter((job["action"], job["target"], members[job["actor"]])
                       for _, _, _, jobs in schedules for job in jobs if "target" in job and job["n"] in successful)
    committed = sql("""SELECT 'apply',job_id,provider_user_id FROM job_applications
        UNION ALL SELECT 'booking',id,seeker_user_id FROM jobs WHERE status='cancelled'
        UNION ALL SELECT 'contact',access_request_id,owner_user_id FROM pii_consent_grants;""").splitlines()
    actual = Counter(tuple(row.split("|")) for row in committed)
    report["committed"] = dict(Counter(row.split("|", 1)[0] for row in committed))
    report["writesMatch"] = actual == expected


def verify(report, members, schedules):
    verify_writes(report, members, schedules)
    report["newestRecall"] = {}
    for area in ["Pune", "Kochi"]:
        seen = member_driver("recall", {"area":area})
        exhaustive = sql(f"""SELECT id FROM jobs WHERE category='plumbing' AND status='posted'
            AND visibility='public' AND location_label='{area}' AND seeker_user_id<>'{members[0]}'
            AND NOT EXISTS (SELECT 1 FROM job_applications a WHERE a.job_id=jobs.id AND a.provider_user_id='{members[0]}')
            ORDER BY created_at DESC,id DESC LIMIT 5;""").splitlines()
        report["newestRecall"][area] = {"expected":exhaustive,"observed":seen,"exactOrder":exhaustive==seen}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=1616)
    parser.add_argument("--inventory", type=int, choices=range(2000,20001), metavar="2000..20000", default=4000)
    parser.add_argument("--active-percent", type=int, choices=range(10,91), metavar="10..90", default=25)
    parser.add_argument("--hot-percent", type=int, choices=range(55,86), metavar="55..85", default=80)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    global DATABASE
    if args.output.exists():
        parser.error("Choose a new report file")
    actual_uid = kubectl("get","namespace","kube-system","-o","jsonpath={.metadata.uid}")
    local_uid = subprocess.check_output(["docker","exec",CLUSTER+"-control-plane","kubectl","--kubeconfig",
        "/etc/kubernetes/admin.conf","get","namespace","kube-system","-o","jsonpath={.metadata.uid}"])
    if actual_uid != local_uid:
        parser.error("Selected context does not match the disposable local kind node")
    api_db = kubectl("exec","deployment/illamhelp-app-api","--","printenv","DATABASE_URL").decode().strip()
    match = re.fullmatch(r"jdbc:postgresql://illamhelp-postgres:5432/(illamhelp|capacity_[a-z0-9]+)", api_db)
    if not match:
        parser.error("The local API must point at the disposable release's PostgreSQL service")
    DATABASE = match.group(1)
    if sql("SELECT count(*) FROM jobs") != "0" or sql("SELECT count(*) FROM users") != "0":
        parser.error("The rehearsal requires a fresh local fixture cluster")
    serving = json.loads(kubectl("get","deployment/illamhelp-app-api","-o","json"))
    if serving["spec"]["replicas"] != 2 or serving["status"].get("readyReplicas") != 2:
        parser.error("Prepare two ready serving replicas using the Helm pool budget before seeding")
    layouts = schedule(args.seed, args.hot_percent, PHASES)
    image_ids = json.loads(kubectl("get","pods","-o","json"))
    report = dict(seed=args.seed, inventory=args.inventory, activePercent=args.active_percent, hotPercent=args.hot_percent,
                  images={p["metadata"]["name"]: [c["imageID"] for c in p["status"].get("containerStatuses",[])]
                          for p in image_ids["items"]}, phases={})
    report["resources"] = serving["spec"]["template"]["spec"]["containers"][0]["resources"]
    report["apiPool"] = next(e["value"] for e in serving["spec"]["template"]["spec"]["containers"][0]["env"] if e["name"]=="DB_POOL_MAX")
    report["sourceHead"] = run(["git","rev-parse","HEAD"]).decode().strip()
    report["sourceDirty"] = bool(run(["git","status","--porcelain","--untracked-files=normal"]))
    report["fixtureSha256"] = {name: hashlib.sha256((HERE / name).read_bytes()).hexdigest()
                               for name in ("marketplace.py", "member-load.mjs", "../fixtures/verify-email.mjs", "seed.sql")}
    report["phaseSchedule"] = {label: {"rate": rate, "seconds": seconds} for label, rate, seconds in PHASES}
    report["scheduleSha256"] = hashlib.sha256(json.dumps(layouts,sort_keys=True).encode()).hexdigest()
    report["dockerResources"] = json.loads(run(["docker","info","--format",'{"cpus":{{.NCPU}},"bytes":{{.MemTotal}}}']))
    video = VIDEO.read_bytes()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    def save():
        tmp = args.output.with_name(args.output.name + ".partial")
        tmp.write_text(json.dumps(report,sort_keys=True)+"\n")
        tmp.replace(args.output)
    if kubectl("get","job/illamhelp-keycloak-bootstrap","--ignore-not-found","-o","name").strip():
        kubectl("wait","--for=condition=complete","job/illamhelp-keycloak-bootstrap","--timeout=450s",timeout=465)
    install_generator()
    try:
        members = member_driver("register", {"members":8, "run":uuid.uuid4().hex[:8]})
        media_job = seed_database(args, members, layouts, video)
        report["markets"] = sql("SELECT location_label,count(*),count(*) FILTER(WHERE status='posted') FROM jobs WHERE category='plumbing' GROUP BY 1 ORDER BY 1").splitlines()
        # Separate fixture ingestion from the foreground workload. Keep incident evidence if draining fails.
        deadline = time.monotonic() + 360
        while sql("SELECT count(*) FROM internal_event_outbox WHERE status='pending'") != "0":
            if time.monotonic() >= deadline:
                raise RuntimeError("Seed backlog did not drain within six minutes")
            time.sleep(2)
        if sql("SELECT count(*) FROM internal_event_outbox WHERE status='failed'") != "0":
            raise RuntimeError("Fixture ingestion left failed events")
        report["recommendedAvailable"] = member_driver("capability", {})
        restart_postgres()
        for label,rate,seconds,jobs in layouts:
            replicas = 1 if label == "one-replica" else 2
            if label == "one-replica":
                kubectl("scale", "deployment/illamhelp-app-api", "--replicas=1")
            kubectl("rollout","status","deployment/illamhelp-app-api","--timeout=150s")
            ready = kubectl("get","deployment/illamhelp-app-api","-o","jsonpath={.status.readyReplicas}")
            if int(ready) != replicas:
                raise RuntimeError(f"Set the local chart to {replicas} serving replicas using its pool budget")
            report["phases"][label] = execute_phase(label,rate,seconds,jobs,media_job,hashlib.sha256(video[:65536]).hexdigest(),report["recommendedAvailable"])
            save()
        verify(report, members, layouts)
        save()
        if not report["writesMatch"] or not all(r["exactOrder"] for r in report["newestRecall"].values()):
            raise RuntimeError("Post-load reconciliation failed; see report")
        for phase in report["phases"].values():
            bad = set(phase["summary"]["outcomes"]) - {"success","http_429","http_503","generator_drop","TimeoutError","partial_page"}
            if bad:
                raise RuntimeError(f"Unexpected request outcomes {sorted(bad)}; see report")
            for action,result in phase["actions"].items():
                if not result["outcomes"].get("success"):
                    raise RuntimeError(f"No successful {action} journeys; see report")
    finally:
        kubectl("scale","deployment/illamhelp-app-api","--replicas=2")
        kubectl("delete","pod",POD,"--wait=false")


if __name__ == "__main__":
    main()
