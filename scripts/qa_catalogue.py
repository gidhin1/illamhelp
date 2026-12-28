"""Validate the IllamHelp test design and build traceability and fresh run sheets."""
import argparse
import csv
import io
import re
from collections import Counter
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
QA = ROOT / "docs/qa"
BRD = ROOT / "docs/brd"
STAGES = "Review Unit Component Integration System Device Qualification Acceptance Operations".split()
STATES = "Built Partial Required Decision Future".split()
CONTROL = re.compile(r"(STD|IND)-\d{3}")
REQ = re.compile(r"[A-Z]{3}-\d{3}")
CASE = re.compile(r"TC-([A-Z]{3}-\d{3})-[A-Z][A-Z0-9]*")
RUN_EXTRA = ["Variant", "Build", "Environment", "Tester", "UTC", "Result", "Actual",
             "Evidence", "Issue or approval", "Reviewer"]


def require(condition, message):
    if not condition:
        raise ValueError(message)


@dataclass(frozen=True)
class Row:
    source: str
    cells: tuple


def read_rows(files, cases=False):
    rows = {}
    pattern = CASE if cases else REQ
    for path in files:
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if not line.startswith("|"):
                continue
            cells = tuple(v.strip() for v in line.strip("|").split("|"))
            key = cells[0]
            location = f"{path.relative_to(ROOT).as_posix()}#L{number}"
            if not pattern.fullmatch(key):
                # The outcome crosswalk repeats a BUS reference together with a caption.
                if not cases and re.fullmatch(r"BUS-\d{3} · .+", key):
                    continue
                require(not re.match(r"(?:TC-|[A-Z]{3}-\d)", key), f"{location}: malformed ID {key}")
                continue
            require(key not in rows, f"{location}: duplicate {key}")
            require(all(cells) and line.endswith("|"), f"{location}: blank or incomplete cell")
            if cases:
                require(len(cells) == 8, f"{location}: expected eight case columns")
            rows[key] = Row(location, cells)
    return rows


def validate(reqs, cases):
    primaries = set()
    for key, row in cases.items():
        _, stage, _, _, _, _, refs, gate = row.cells
        primary = CASE.fullmatch(key).group(1)
        primaries.add(primary)
        require(primary in reqs, f"{key}: orphan requirement {primary}")
        require(stage in STAGES, f"{key}: unknown stage {stage}")
        require(gate in reqs and gate.startswith("GAT-"), f"{key}: invalid gate {gate}")
        if primary.startswith("GAT-"):
            require(primary == gate, f"{key}: gate does not match")
        controls = refs.split()
        require(len(set(controls)) == len(controls), f"{key}: duplicate control")
        require(any(c.startswith("STD-") for c in controls), f"{key}: missing standard")
        for ref in controls:
            require(CONTROL.fullmatch(ref) and ref in reqs, f"{key}: unknown control {ref}")
        if CONTROL.fullmatch(primary):
            require(primary in controls, f"{key}: missing direct control {primary}")
        for related in re.findall(r"\b[A-Z]{3}-\d{3}\b", " ".join(row.cells[3:6])):
            if related != "SHA-256":
                require(related in reqs, f"{key}: unresolved reference {related}")
    missing = reqs.keys() - primaries
    require(not missing, f"No direct case: {sorted(missing)}")
    for key, row in reqs.items():
        if key[:3] not in {"BUS", "FUT", "DEC", "GAT", "UAT"}:
            require(row.cells[1] in STATES, f"{key}: unknown BRD state")
    families = Counter(k[:3] for k in reqs)
    for family, count in families.items():
        for number in range(1, count + 1):
            key = f"{family}-{number:03}"
            require(key in reqs, f"Missing BRD identifier {key}")


def check_contract(cases):
    """Compare literal case targets with Spring mappings, unary RPCs and browser routes."""
    routes = set()
    retired = set()
    for path in (ROOT / "api-java/src/main/java").rglob("*Controller.java"):
        src = path.read_text(encoding="utf-8")
        prefix = "".join(re.findall(r'@RequestMapping\("([^"]+)"\)', src))
        for method, arg in re.findall(r"@(Get|Post|Patch|Delete|Put)Mapping(?:\(([^)]*)\))?", src):
            target = retired if path.stem in {"MediaController", "AdminMediaController"} else routes
            for suffix in re.findall(r'"([^"]+)"', arg) or [""]:
                choices = re.search(r"\{\w+:([^}]+)\}", suffix)
                for mode in choices.group(1).split("|") if choices else [""]:
                    url = prefix + re.sub(r"\{\w+:[^}]+\}", mode, suffix)
                    target.add(f"{method.upper()} /api{url}")
    contracts = (BRD / "contracts.md").read_text(encoding="utf-8")
    documented = set(re.findall(r"^\| \x60((?:GET|POST|PATCH|DELETE|PUT) /api/[^\x60]+)\x60", contracts, re.M))
    require(routes == documented, f"BRD and Spring disagree: {sorted(routes ^ documented)}")
    require(retired == {
        "GET /api/media", "GET /api/media/public/{ownerUserId}",
        "POST /api/media/upload-ticket", "POST /api/media/{mediaId}/complete",
        "GET /api/admin/media/moderation-queue", "GET /api/admin/media/{mediaId}/moderation",
        "POST /api/admin/media/moderation/process", "POST /api/admin/media/{mediaId}/review"
    }, "Review retired media handlers and TC-INT-001-X")
    proto = (ROOT / "api-java/src/main/protobuf/media/media.proto").read_text(encoding="utf-8")
    rpcs = {f"{service}.{rpc}" for service, body in re.findall(r"service\s+(\w+)\s*\{([^}]*)}", proto)
            for rpc in re.findall(r"rpc\s+(\w+)\s*\(", body)}
    documented_rpc = set(re.findall(r"^\| \x60(\w+Service\.\w+)\x60", contracts, re.M))
    require(rpcs == documented_rpc, f"BRD and RPC disagree: {sorted(rpcs ^ documented_rpc)}")
    # New actions require a recovery entry. Classify new read-only RPCs explicitly.
    read_only = {"MediaService.ListMyMedia", "MediaService.ListProfileMedia",
                 "MediaService.ListJobMedia", "MediaService.ListVerificationDocuments",
                 "AdminMediaService.ListModerationQueue", "AdminMediaService.GetModerationDetails"}
    writes = {r for r in routes if not r.startswith("GET ")} | (rpcs - read_only)
    validate_recovery(writes, (QA / "mutation-recovery.md").read_text(encoding="utf-8"))
    app = ROOT / "web/src/app"
    edge = {"/" + p.parent.relative_to(app).as_posix() for p in app.rglob("route.ts")}
    expected = routes | rpcs | edge
    found = []
    for key, row in cases.items():
        if re.fullmatch(r"TC-INT-\d{3}-[HRW]\d+", key):
            target = re.match(r"\x60([^\x60]+)\x60", row.cells[4])
            require(target, f"{key}: missing operation")
            found.append(target.group(1))
    require(len(found) == len(set(found)), "Duplicate named operation")
    require(set(found) == expected, f"Case target drift: {sorted(set(found) ^ expected)}")
    screens = unquote((BRD / "screens.md").read_text(encoding="utf-8"))
    for base, glob in [(app, "page.tsx"), (ROOT / "admin/src/app", "page.tsx"),
                       (app, "not-found.tsx"), (ROOT / "admin/src/app", "not-found.tsx"),
                       (ROOT / "mobile/src/screens", "*.tsx")]:
        for src in base.rglob(glob):
            require(src.relative_to(ROOT).as_posix() in screens, f"Missing screen in BRD: {src.name}")
    print(f"Operation inventory: {len(routes)} HTTP, {len(rpcs)} RPC, {len(edge)} browser handlers")


def validate_recovery(writes, text):
    rows = re.findall(r"^\| \x60([^\x60]+)\x60 \|", text, re.M)
    require(len(rows) == len(set(rows)), "Duplicate recovery entry")
    require(set(rows) == writes, f"Recovery entry drift: {sorted(set(rows) ^ writes)}")


def validate_links(paths):
    for path in paths:
        for destination in re.findall(r"\]\(((?:[^\s()]|\([^()]*\))+)\)", path.read_text(encoding="utf-8")):
            if destination.startswith(("https://", "http://", "#")):
                continue
            file = (path.parent / unquote(destination.split("#")[0])).resolve()
            require(file.is_relative_to(ROOT) and file.exists(), f"{path.name}: broken link {destination}")


def plain(value):
    return re.sub(r"\[([^\]]+)\]\((?:[^\s()]|\([^()]*\))+\)", r"\1", value).replace(chr(96), "").replace("**", "")


def named_assertions(cases):
    """Only count explicit case IDs in test names. Suite proximity is insufficient."""
    tests = ROOT / "packages/shared-types/test/qa-journeys.test.ts"
    assertions = {}
    for number, line in enumerate(tests.read_text(encoding="utf-8").splitlines(), 1):
        match = re.search(r'\bit\("(TC-[A-Z0-9-]+) ', line)
        if match:
            key = match.group(1)
            require(key in cases and key not in assertions, f"Unknown or duplicate automated case {key}")
            assertions[key] = f"{tests.relative_to(ROOT).as_posix()}#L{number}"
    expected = {k for k, v in cases.items() if "engineering.md#" in v.source and v.cells[1] == "Unit"}
    require(assertions.keys() == expected, f"Unit test links drifted: {sorted(expected ^ assertions.keys())}")
    # Link each explicit case in a scenario, including multi-actor fixtures.
    def add(key, suite, source, number):
        require(key in cases, f"Unknown {suite} case {key}")
        target = f"{source.relative_to(ROOT).as_posix()}#L{number}"
        assertions[key] = " ".join(filter(None, [assertions.get(key), target]))

    def collect(suite, files, pattern):
        declaration = re.compile("^" + pattern, re.MULTILINE)
        for source in sorted(files):
            text = source.read_text(encoding="utf-8")
            for title in declaration.finditer(text):
                for key in re.findall(r"\bTC-[A-Z0-9-]+\b", title[1]):
                    add(key, suite, source, text.count("\n", 0, title.start(1)) + 1)

    collect("browser", (ROOT / "tests/playwright").rglob("*.spec.ts"),
            r"""\s*(?:test|pairTest)\(["'`](.+?)["'`],\s*""")
    # The dedicated unit catalogue above has stricter completeness checks.
    # Only link individual component tests, never an enclosing describe block.
    # Allow a literal table of scalar values or rows on preceding lines.
    table = r"\[(?:[^\[\]]|\[[^\[\]]*\])*\]"
    for directory in ("packages/shared-types/test", "packages/media-client/test", "web/src", "admin/src",
                      "mobile/src", "mobile/tests"):
        files = (file for file in (ROOT / directory).rglob("*.test.*")
                 if file.suffix in {".ts", ".tsx", ".mjs"} and file != tests)
        collect("component", files,
                rf"""\s*(?:it|test)(?:\.skipIf\([^)]*\))?(?:\.each\({table}\))?\(\s*["'`](.+?)["'`],\s*""")
    # Opt-in integration checks declare their cases on the actual scenario.
    collect("replica", (ROOT / "tests/overload").glob("*.py"),
            r"def check_\w+\(.*\):  # (TC-[A-Z0-9-]+(?: TC-[A-Z0-9-]+)*)$")
    collect("issuer", (ROOT / "tests/overload").glob("*.mjs"),
            r"(?:export )?async function check\w+\(.*\) \{ // (TC-[A-Z0-9-]+(?: TC-[A-Z0-9-]+)*)$")
    java_tests = (source for source in (ROOT / "api-java/src/test").rglob("*.java")
                  if source.name.endswith(("Test.java", "Tests.java")))
    collect("JUnit", java_tests,
            r'\s*@DisplayName\("([^"]+)"\)')
    collect("QA", (ROOT / "tests/qa").glob("test_*.py"),
            r'\s*def test_\w+\(self\):  # (TC-[A-Z0-9-]+)$')
    return assertions


def trace(reqs, cases):
    named = named_assertions(cases)
    yield ["Requirement", "BRD state or scope", "Requirement summary", "BRD location", "Case",
           "Test location", "Stage", "Technique", "Standards and obligations", "Gate", "Priority and owner",
           "Explicit automated assertion (blank if not linked)"]
    for key, row in sorted(cases.items()):
        primary = CASE.fullmatch(key).group(1)
        req = reqs[primary]
        fields = req.cells
        scope = {"BUS": "Outcome", "UAT": "Scenario", "FUT": "Future",
                 "DEC": "Decision", "GAT": "Gate"}.get(primary[:3], fields[1])
        text = plain(fields[1] if primary[:3] in ("BUS", "FUT", "UAT") else fields[2])
        _, stage, technique, _, _, _, refs, gate = row.cells
        summary = text if len(text) <= 165 else text[:162].rsplit(" ", 1)[0] + "…"
        yield [primary, scope, summary, req.source, key, row.source, stage, technique,
               refs, gate, reqs[gate].cells[1], named.get(key, "")]


def reverse(reqs, cases):
    yield ["Control", "BRD location", "Control and sources", "Linked requirements",
           "Gates", "Case count", "Case IDs"]
    for ref in sorted(k for k in reqs if CONTROL.fullmatch(k)):
        linked = sorted(k for k, row in cases.items() if ref in row.cells[6].split())
        primaries = sorted({CASE.fullmatch(k).group(1) for k in linked})
        gates = sorted({cases[k].cells[7] for k in linked})
        yield [ref, reqs[ref].source, reqs[ref].cells[2], " ".join(primaries),
               " ".join(gates), len(linked), " ".join(linked)]


def as_csv(rows):
    out = io.StringIO(newline="")
    writer = csv.writer(out, lineterminator="\n")
    for row in rows:
        require(all(not str(cell).lstrip().startswith(("=", "+", "-", "@")) for cell in row),
                f"Unsafe spreadsheet prefix at {row[0]}")
        writer.writerow(row)
    return out.getvalue()


def run_sheet(cases):
    yield ["Case", "Stage", "Technique", "Setup", "Procedure", "Expected", "Controls", "Gate", *RUN_EXTRA]
    for case in sorted(cases):
        yield [*cases[case].cells, "", "", "", "", "", "Not run", "", "", "", ""]


def report(path, cases):
    results = Counter()
    executed = set()
    variants = set()
    with path.open(newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        require(reader.fieldnames == next(run_sheet(cases)), "Run sheet columns changed")
        for line, fields in enumerate(reader, 2):
            key = fields["Case"]
            require(key in cases and None not in fields and None not in fields.values(), f"Invalid run row {line}")
            require(tuple(fields[name] for name in reader.fieldnames[:8]) == cases[key].cells,
                    f"{key}: design changed since preparation")
            variant = (key, fields["Variant"].strip())
            require(variant not in variants, f"Duplicate execution variant {variant}")
            variants.add(variant)
            executed.add(key)
            result = fields["Result"]
            require(result in {"Not run", "Pass", "Fail", "Blocked", "Excluded"}, f"{key}: invalid result")
            if result != "Not run":
                needed = ["Variant", "Build", "Environment", "Tester", "UTC", "Actual", "Evidence"]
                if result != "Pass":
                    needed.append("Issue or approval")
                if result == "Excluded":
                    needed.append("Reviewer")
                require(all(fields[k].strip() for k in needed), f"{key}: incomplete result or evidence")
                try:
                    datetime.strptime(fields["UTC"], "%Y-%m-%dT%H:%M:%SZ")
                except ValueError as exc:
                    raise ValueError(f"{key}: expected UTC like 2026-12-15T10:30:00Z") from exc
            results[result] += 1
    require(executed == cases.keys(), f"Missing run rows: {sorted(cases.keys() - executed)}")
    print("Recorded execution rows only. Configuration coverage and release require independent review.")
    print(dict(results))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--check", action="store_true", help="validate committed matrices (default)")
    modes.add_argument("--write", action="store_true", help="regenerate both design matrices")
    modes.add_argument("--prepare", type=Path, help="create a fresh, unexecuted CSV at a new path")
    modes.add_argument("--report", type=Path, help="validate and count evidence in a completed or partial CSV")
    args = parser.parse_args()
    source_files = [ROOT / "BUSINESS_REQUIREMENTS.md", *sorted(BRD.glob("*.md"))]
    case_files = sorted((QA / "cases").glob("*.md"))
    reqs = read_rows(source_files)
    cases = read_rows(case_files, cases=True)
    require(reqs and cases, "Missing BRD or case files")
    validate(reqs, cases)
    check_contract(cases)
    for name, rows in [("traceability.csv", trace(reqs, cases)), ("standards.csv", reverse(reqs, cases))]:
        path = QA / name
        content = as_csv(rows)
        if args.write:
            path.write_text(content, encoding="utf-8")
        else:
            require(path.exists() and path.read_text(encoding="utf-8") == content,
                    f"Stale {name}. Review source changes, then run with --write.")
    validate_links([ROOT / "TEST_PLAN.md", *QA.rglob("*.md"), *source_files])
    if args.prepare:
        content = as_csv(run_sheet(cases))
        args.prepare.parent.mkdir(parents=True, exist_ok=True)
        with args.prepare.open("x", encoding="utf-8", newline="") as stream:
            stream.write(content)
    if args.report:
        report(args.report, cases)
    print(f"Design coverage: {len(reqs)} BRD IDs, {len(cases)} cases, "
          f"{sum(bool(CONTROL.fullmatch(k)) for k in reqs)} controls")
    print(dict(sorted(Counter(row.cells[1] for row in cases.values()).items())))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, csv.Error) as exc:
        raise SystemExit(str(exc)) from exc
