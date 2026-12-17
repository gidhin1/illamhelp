"""Private QA cycles. The frozen design and append-only batches own the data.

run.csv is a validated projection of the latest observation for each case and variant.
"""
import csv
import fcntl
import hashlib
import io
import json
import os
import re
import tempfile
from collections import Counter
from contextlib import contextmanager, redirect_stdout
from datetime import datetime, timezone
from pathlib import Path

if __package__:
    from . import qa_catalogue as qa
    from .fixture_provenance import check_redacted
else:
    import qa_catalogue as qa
    from fixture_provenance import check_redacted


HEADER = next(qa.run_sheet({}))
RUN_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,79}")


def _utc():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _catalogue():
    requirements = qa.read_rows([qa.ROOT / "BUSINESS_REQUIREMENTS.md", *qa.BRD.glob("*.md")])
    cases = qa.read_rows((qa.QA / "cases").glob("*.md"), cases=True)
    qa.validate(requirements, cases)
    trace = (qa.QA / "traceability.csv").read_text(encoding="utf-8")
    qa.require(trace == qa.as_csv(qa.trace(requirements, cases)), "Stale QA traceability")
    # Include the full requirement text, even where traceability displays a summary.
    content = [row.cells for rows in (requirements, cases) for _, row in sorted(rows.items())]
    return cases, hashlib.sha256(json.dumps(content).encode()).hexdigest()


def _path(root, run_id):
    qa.require(isinstance(run_id, str) and RUN_ID.fullmatch(run_id), "Invalid run ID")
    path = root / run_id
    qa.require(not root.is_symlink() and not path.is_symlink(), "Unsafe run directory")
    return path


@contextmanager
def _lock(path):
    # Serialize CLI writers, including two imports racing on the same run.
    fd = os.open(path / ".lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def _read(path):
    qa.require(path.is_file() and not path.is_symlink(), f"Missing or unsafe {path.name}")
    return path.read_bytes()


def _create(path, content):
    with path.open("xb") as out:
        os.fchmod(out.fileno(), 0o600)
        out.write(content)
        out.flush()
        os.fsync(out.fileno())


def _sheet(rows):
    return qa.as_csv([HEADER, *([r[h] for h in HEADER] for r in rows)]).encode()


def _metadata(path):
    meta = json.loads(_read(path / "metadata.json"))
    required = ("id", "build", "environment", "platform", "variant", "created", "catalogue", "initial")
    qa.require(isinstance(meta, dict) and all(isinstance(meta.get(k), str) and meta[k] for k in required),
               "Invalid run metadata")
    qa.require(meta["id"] == path.name, "Mismatched run ID")
    return meta


def start(root: Path, run_id: str, build: str, environment: str, platform: str, variant: str, *, created=None):
    path = _path(root, run_id)
    values = [build, environment, platform, variant]
    qa.require(all(isinstance(v, str) and v.strip() == v and v for v in values),
               "Supply a build, environment, platform and variant without outer whitespace")
    # The validated GitHub run ID is long enough to resemble a phone number.
    if not re.fullmatch(r"ci-[1-9][0-9]{0,19}-[1-9][0-9]{0,19}", run_id):
        check_redacted([run_id])
    check_redacted(values)
    qa.as_csv([values])
    cases, digest = _catalogue()
    _, *blank = qa.run_sheet(cases)
    rows = [dict(zip(HEADER, cells), Build=build, Environment=environment, Variant=variant)
            for cells in blank]
    initial = _sheet(rows)
    if created is not None:
        datetime.strptime(created, "%Y-%m-%dT%H:%M:%SZ")
    meta = dict(id=run_id, build=build, environment=environment, platform=platform, variant=variant,
                created=created or _utc(), catalogue=digest, initial=hashlib.sha256(initial).hexdigest())
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with _lock(root), tempfile.TemporaryDirectory(dir=root, prefix=".new-") as tmp:
        qa.require(not path.exists(), f"Run already exists: {run_id}")
        folder = Path(tmp)
        _create(folder / "metadata.json", json.dumps(meta).encode())
        _create(folder / "initial.csv", initial)
        (folder / "metadata.json").chmod(0o400)
        (folder / "initial.csv").chmod(0o400)
        _create(folder / "run.csv", initial)
        (folder / "history").mkdir(mode=0o700)
        folder.rename(path)
    return path / "run.csv"


def list_runs(root):
    if not root.exists():
        return []
    qa.require(not root.is_symlink(), "Unsafe run directory")
    with _lock(root):
        return [_metadata(_path(root, p.name)) for p in sorted(root.iterdir())
                if RUN_ID.fullmatch(p.name) and p.is_dir() and (p / "metadata.json").exists()]


def _key(row):
    return row["Case"], row["Variant"]


def _batches(path):
    folder = path / "history"
    qa.require(folder.is_dir() and not folder.is_symlink(), "Missing or unsafe history")
    for number, batch in enumerate(sorted(folder.iterdir()), 1):
        data = _read(batch)
        digest = hashlib.sha256(data).hexdigest()
        qa.require(batch.name == f"{number:08d}-{digest}.json", "Damaged QA history")
        yield json.loads(data)


def history(root, run_id):
    path = _path(root, run_id)
    with _lock(path):
        _metadata(path)
        return [row for batch in _batches(path) for row in batch]


def _snapshot(path, meta, editing=False):
    initial = _read(path / "initial.csv")
    qa.require(hashlib.sha256(initial).hexdigest() == meta["initial"], "Damaged initial run sheet")
    rows = {_key(r): r for r in csv.DictReader(io.StringIO(initial.decode(), newline=""))}
    qa.require(all((r["Build"], r["Environment"], r["Variant"]) ==
                   (meta["build"], meta["environment"], meta["variant"]) for r in rows.values()),
               "Run metadata differs from the frozen sheet")
    batches = list(_batches(path))
    for batch in batches:
        if batch is batches[-1]:
            previous = rows.copy()
        rows.update((_key(r), r) for r in batch)
    if not editing:
        current = _read(path / "run.csv")
        expected = _sheet(rows.values())
        if current != expected:
            # A writer may have committed its batch and stopped before replacing
            # the projection. Only repair a byte-for-byte known earlier sheet.
            qa.require(batches and current == _sheet(previous.values()),
                       "Changed run.csv, import edits explicitly")
            with tempfile.TemporaryDirectory(dir=path) as tmp:
                _create(Path(tmp) / "run.csv", expected)
                (Path(tmp) / "run.csv").replace(path / "run.csv")
    return rows, batches


def load(root, run_id):
    path = _path(root, run_id)
    with _lock(path):
        meta = _metadata(path)
        rows, _ = _snapshot(path, meta)
        return dict(meta, rows=list(rows.values()))


def _validate(sheet, cases):
    with redirect_stdout(io.StringIO()):
        qa.report(sheet, cases)


def _commit(path, cases, rows, batches, attempts):
    if not attempts:
        return
    for row in attempts:
        check_redacted(row[field] for field in qa.RUN_EXTRA if field != "UTC")
    # A single immutable batch is the commit point. Validate intermediate retries
    # as well as the final sheet so a later pass cannot hide missing evidence.
    with tempfile.TemporaryDirectory(dir=path) as tmp:
        sheet = Path(tmp) / "run.csv"
        changed = set()
        for row in attempts:
            key = _key(row)
            if key in changed:
                _create(sheet, _sheet(rows.values()))
                _validate(sheet, cases)
                sheet.unlink()
                changed.clear()
            changed.add(key)
            rows[key] = row
        _create(sheet, _sheet(rows.values()))
        _validate(sheet, cases)
        data = json.dumps(attempts, ensure_ascii=False).encode()
        batch = Path(tmp) / "batch"
        _create(batch, data)
        batch.chmod(0o400)
        name = f"{len(batches) + 1:08d}-{hashlib.sha256(data).hexdigest()}.json"
        os.link(batch, path / "history" / name)
        sheet.replace(path / "run.csv")


def _editable(path, editing=False):
    meta = _metadata(path)
    cases, digest = _catalogue()
    qa.require(digest == meta["catalogue"], "Catalogue changed, start a new run")
    rows, batches = _snapshot(path, meta, editing)
    return meta, cases, rows, batches


def _attempt(meta, cases, case_id, result, actual, evidence, tester, issue="", reviewer="", variant=None, *, utc=None):
    qa.require(case_id in cases, f"Unknown case {case_id}")
    variant = meta["variant"] if variant is None else variant
    fields = [variant, meta["build"], meta["environment"], tester, _utc() if utc is None else utc, result,
              actual, evidence, issue, reviewer]
    qa.require(all(isinstance(v, str) for v in fields) and variant.strip() == variant and
               result != "Not run", "Invalid observation or variant")
    return dict(zip(HEADER, [*cases[case_id].cells, *fields]))


def record_many(root, run_id, attempts):
    path = _path(root, run_id)
    with _lock(path):
        meta, cases, rows, batches = _editable(path)
        new = [_attempt(meta, cases, **fields) for fields in attempts]
        _commit(path, cases, rows, batches, new)
        return new


def record(root, run_id, case_id, result, actual, evidence, tester, issue="", reviewer="", variant=None):
    return record_many(root, run_id, [dict(case_id=case_id, result=result, actual=actual, evidence=evidence,
                                           tester=tester, issue=issue, reviewer=reviewer, variant=variant)])[0]


def import_sheet(root, run_id, path):
    """Merge complete manual sheets without resetting unmentioned variants or replaying observations."""
    folder = _path(root, run_id)
    with _lock(folder):
        path = Path(path)
        local = path.resolve() == (folder / "run.csv").resolve()
        meta, cases, rows, batches = _editable(folder, editing=local)
        data = _read(path)
        with tempfile.TemporaryDirectory(dir=folder) as tmp:
            source = Path(tmp) / "import.csv"
            _create(source, data)
            _validate(source, cases)
        seen = {tuple(r[h] for h in HEADER) for batch in batches for r in batch}
        new = []
        for row in csv.DictReader(io.StringIO(data.decode("utf-8-sig"), newline="")):
            qa.require(row["Build"] in ("", meta["build"]) and row["Environment"] in ("", meta["environment"]),
                       "Build or environment mismatch")
            if row["Result"] == "Not run":
                continue
            qa.require(row["Variant"] == row["Variant"].strip(), "Invalid execution variant")
            if tuple(row[h] for h in HEADER) not in seen:
                previous = rows.get(_key(row))
                qa.require(not previous or row["UTC"] >= previous["UTC"], "Stale manual observation")
                new.append(row)
        if local and not new:
            qa.require(data == _sheet(rows.values()), "No new observations, restore the original run sheet")
        _commit(folder, cases, rows, batches, new)
        return len(new)


# A known feature change exercises its domain and shared contracts across surfaces.
# Unclassified changes (including shared dependencies or schema) require all cases.
IMPACT = {
    "jobs": "JOB DSC APP BKG LST PPL CON MED REP ALT VER",
    "connections": "PPL CON LST PRF JOB APP DSC ALT MED",
    "consent": "CON PPL PRF DAT ALT MED",
    "profiles": "PRF CON PPL DSC ACC MED REP",
    "notifications": "ALT PPL CON APP BKG VER MED MOD",
    "auth": "ACC IDN SES HLP ADM PRF CON VER MED ANA",
    "media": "MED MOD VER ADM JOB PRF CON ACC ALT",
    "analytics": "ANA DAT ACC VER",
}


def regression(root, run_id, changed_paths):
    attempts = history(root, run_id)
    retries = Counter(map(_key, attempts))
    cases, digest = _catalogue()
    if digest != _metadata(_path(root, run_id))["catalogue"]:
        return sorted(cases)
    targets = {qa.CASE.fullmatch(r["Case"]).group(1) for r in attempts
               if r["Result"] in ("Fail", "Blocked") or retries[_key(r)] > 1}
    families = set()
    for changed in changed_paths:
        if ".." in Path(changed).parts:
            return sorted(cases)
        path = Path(changed).as_posix()
        match = re.match(r"api-java/src/(?:main|test)/java/com/illamhelp/api/([^/]+)/", path)
        if match and match[1] in IMPACT:
            families.update(IMPACT[match[1]].split())
        elif path.startswith(("web/src/", "mobile/src/", "admin/src/")):
            families.update("ADM ACC ALT ANA APP BKG CON DSC HLP IDN JOB LST MED MOD PPL PRF REP SES SUP VER".split())
        else:
            return sorted(cases)
        families.update("BUS DAT GAT IND INT NFR OPS QAQ REL SAF SCR STD UAT UXQ".split())
    targets.update(qa.CASE.fullmatch(key).group(1) for key in cases if key[3:6] in families)
    references = {key: set(qa.REQ.findall(key + " " + " ".join(row.cells[3:6])))
                  for key, row in cases.items()}
    primary = targets.copy()
    for key, refs in references.items():
        if qa.CASE.fullmatch(key).group(1) in primary:
            targets.update(refs)
    return sorted(key for key, refs in references.items() if targets & refs)
