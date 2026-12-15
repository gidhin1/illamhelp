"""Read private test reports without exporting runner-supplied text or attachments."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re
import xml.etree.ElementTree as ET


MAX_BYTES = 16 * 1024 * 1024
MAX_ATTEMPTS = 50_000
MAX_XML_ELEMENTS = 200_000
CASE = re.compile(r"(?<![\w-])TC-[A-Z]{3}-[0-9]{3}-[A-Z][A-Z0-9]*(?![\w-])")
SKIPPED = {"skipped", "skip", "pending", "todo", "disabled", "ignored", "notrun"}


def _objects(parent, key, *, optional=False):
    items = parent.get(key, [] if optional else None)
    if not isinstance(items, list) or not all(isinstance(item, dict) for item in items):
        raise ValueError(f"Expected a list of objects in {key}")
    return items


def _text(value):
    return value.strip() if isinstance(value, str) else ""


def _unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate JSON key in report")
    return obj


def _invalid_constant(_value):
    raise ValueError("Invalid JSON number in report")


def _status(value):
    if value == "passed":
        return "Pass"
    if value in ("failed", "timedOut"):
        return "Fail"
    if isinstance(value, str) and value in SKIPPED:
        return "Not run"
    return "Blocked"


def _vitest(report):
    # Vitest's JSON reporter exposes the final assertion only. Never infer a
    # successful retry from suite totals or manufacture earlier attempts.
    for suite in _objects(report, "testResults"):
        file = _text(suite.get("name")).replace("\\", "/")
        # Vitest emits absolute paths. Keep the package and module, not the
        # machine-dependent checkout prefix, in the suite fingerprint.
        relative = re.search(r"(?:^|/)((?:packages|web|admin|mobile)/.+)$", file)
        if relative:
            file = relative.group(1)
        tests = _objects(suite, "assertionResults")
        broken = bool(suite.get("message")) or (
            suite.get("status", "passed") != "passed"
            and not any(test.get("status") == "failed" for test in tests)
        )
        if not tests and broken:
            yield (file,), "", "Blocked", 1
        for test in tests:
            title = _text(test.get("title", test.get("fullName")))
            parents = test.get("ancestorTitles", [])
            if not isinstance(parents, list) or not all(isinstance(p, str) for p in parents):
                raise ValueError("Malformed Vitest suite title")
            result = _status(test.get("status"))
            if result == "Pass" and (broken or test.get("failureMessages") or test.get("retryCount")):
                result = "Blocked"
            yield (file, *parents), title, result, 1


def _playwright(report, parents=(), depth=0):
    if depth > 64:
        raise ValueError("Playwright nesting limit exceeded")
    for suite in _objects(report, "suites", optional=depth > 0):
        scope = (*parents, _text(suite.get("title")))
        for spec in _objects(suite, "specs", optional=True):
            title = _text(spec.get("title"))
            file = _text(spec.get("file")) or _text(suite.get("file"))
            tests = _objects(spec, "tests")
            if not tests:
                yield (*scope, file), title, "Blocked", 1
            for test in tests:
                project = _text(test.get("projectId")) or _text(test.get("projectName"))
                identity = (*scope, file, project)
                results = _objects(test, "results")
                outcome = test.get("status")
                if not results:
                    yield identity, title, "Not run" if outcome == "skipped" else "Blocked", 1
                for index, attempt in enumerate(results):
                    retry = attempt.get("retry", index)
                    if type(retry) is not int or not 0 <= retry < MAX_ATTEMPTS:
                        raise ValueError("Invalid Playwright retry index")
                    # An expected failure in Playwright is still a failed business check.
                    result = _status(attempt.get("status"))
                    if result == "Pass":
                        if test.get("expectedStatus", "passed") == "failed":
                            result = "Fail"
                        elif (attempt.get("error") or attempt.get("errors") or retry != index
                              or test.get("expectedStatus", "passed") != "passed"
                              or outcome not in (None, "expected", "flaky")
                              or (spec.get("ok") is False and len(tests) == 1)
                              or (outcome == "flaky" and index == 0)):
                            result = "Blocked"
                    yield identity, title, result, retry + 1
        yield from _playwright(suite, scope, depth + 1)


def _tag(element):
    return element.tag.rsplit("}", 1)[-1]


class _JUnitTree(ET.TreeBuilder):
    """Bound element allocation while parsing, including ignored subtrees."""
    elements = 0
    depth = 0

    def start(self, tag, attrs):
        self.elements += 1
        self.depth += 1
        if self.elements > MAX_XML_ELEMENTS or self.depth > 128:
            raise ValueError("JUnit XML structure exceeds limit")
        return super().start(tag, attrs)

    def end(self, tag):
        self.depth -= 1
        return super().end(tag)


def _junit_attempts(test):
    tags = [_tag(child) for child in test]
    # Surefire uses flaky* for failures before a successful retry, and
    # rerun* for attempts following a failed initial run that never passed.
    retries = {"flakyFailure": "Fail", "flakyError": "Blocked",
               "rerunFailure": "Fail", "rerunError": "Blocked"}
    for tag in tags:
        if tag.startswith("flaky") and tag in retries:
            yield retries[tag]
    status = test.get("status", "run").lower()
    verdict = test.get("result", "completed").lower()
    if "failure" in tags or status in ("failed", "failure") or verdict in ("failed", "failure"):
        yield "Fail"
    elif "error" in tags or status == "error" or verdict == "error":
        yield "Blocked"
    elif "skipped" in tags or status in SKIPPED or verdict in SKIPPED:
        yield "Not run"
    elif (status not in ("run", "passed", "success", "completed")
          or verdict not in ("passed", "success", "completed")
          or any(tag not in ("system-out", "system-err", "properties", "flakyFailure", "flakyError")
                 for tag in tags)):
        yield "Blocked"
    else:
        # A plain JUnit testcase element is the success representation.
        yield "Pass"
    for tag in tags:
        if tag.startswith("rerun") and tag in retries:
            yield retries[tag]


def _junit(suite, parents=(), depth=0):
    if depth > 64 or _tag(suite) not in ("testsuites", "testsuite"):
        raise ValueError("Invalid JUnit suite")
    scope = (*parents, _text(suite.get("name")))
    records = []
    interrupted = False
    for child in suite:
        tag = _tag(child)
        if tag in ("testsuite", "testsuites"):
            records.extend(_junit(child, scope, depth + 1))
        elif tag == "testcase":
            title = _text(child.get("name"))
            for index, result in enumerate(_junit_attempts(child), 1):
                records.append(((*scope, _text(child.get("classname"))), title, result, index))
        elif tag in ("error", "failure"):
            interrupted = True
        if len(records) > MAX_ATTEMPTS:
            raise ValueError("QA report exceeds attempt limit")
    # Missing outcome markers make any apparent successes in this suite unsafe.
    seen = Counter(record[2] for record in records)
    # Surefire reports a single testcase for multiple recorded attempts.
    tests = sum(index == 1 for _, _, _, index in records)
    for attr, observed in (("tests", tests), ("failures", seen["Fail"]),
                           ("errors", seen["Blocked"]), ("skipped", seen["Not run"])):
        count = suite.get(attr)
        if count is None:
            continue
        if not re.fullmatch(r"[0-9]{1,9}", count):
            raise ValueError("Invalid JUnit suite count")
        interrupted |= int(count) != observed if attr == "tests" else int(count) > observed
    if interrupted and not records:
        yield scope, "", "Blocked", 1
    for identity, title, result, index in records:
        yield identity, title, "Blocked" if interrupted and result == "Pass" else result, index


def _json_records(report, format):
    if report.get("errors"):
        yield (), "", "Blocked", 1
    yield from (_playwright(report) if format == "playwright" else _vitest(report))


def parse(path: Path, format: str, case_ids: set[str]) -> list[dict]:
    """Return one row per observed attempt. Only explicit, unambiguous IDs map.

    Titles, paths and properties may themselves contain private data. Use the
    fingerprint for local correlation and keep the name safe for spreadsheets.
    """
    if format not in ("junit", "vitest", "playwright"):
        raise ValueError("Unknown QA report format")
    if not path.is_file() or path.is_symlink():
        raise ValueError("Expected a regular report file")
    with path.open("rb") as stream:
        data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("QA report exceeds size limit")
    rows = []
    attempts = Counter()
    try:
        source = data.decode("utf-8-sig")
        runner_error = False
        if format == "junit":
            # Parse UTF-8 text only, so a second XML encoding cannot bypass this check.
            if "\x00" in source or re.search(r"<!\s*(?:DOCTYPE|ENTITY)\b", source, re.I):
                raise ValueError("DTD and entities are forbidden in JUnit reports")
            records = _junit(ET.fromstring(source, parser=ET.XMLParser(target=_JUnitTree())))
        else:
            report = json.loads(source, object_pairs_hook=_unique, parse_constant=_invalid_constant)
            if not isinstance(report, dict):
                raise ValueError("Expected a JSON report object")
            runner_error = bool(report.get("errors"))
            records = _json_records(report, format)
        for scope, title, result, index in records:
            if len(rows) >= MAX_ATTEMPTS:
                raise ValueError("QA report exceeds attempt limit")
            if len(scope) > 128 or len(title) + sum(map(len, scope)) > 16384:
                raise ValueError("Test identity exceeds size limit")
            refs = set(CASE.findall(title))
            case = next(iter(refs)) if len(refs) == 1 and refs <= case_ids else None
            digest = sha256(json.dumps([format, scope, title]).encode()).hexdigest()
            attempts[digest] = max(attempts[digest] + 1, index)
            rows.append({"case": case, "result": "Blocked" if not title and result == "Pass" else result,
                         "name": f"{format} {case or 'unmapped'} {digest[:12]}",
                         "attempt": attempts[digest], "fingerprint": digest})
        if format == "vitest":
            counts = Counter(row["result"] for row in rows)
            if report.get("success") is False and not counts["Fail"]:
                runner_error = True
            for field, outcome in (("numFailedTests", "Fail"), ("numPassedTests", "Pass")):
                if field in report:
                    count = report[field]
                    runner_error |= type(count) is not int or count != counts[outcome]
        if runner_error:
            for row in rows:
                if row["result"] == "Pass":
                    row["result"] = "Blocked"
    except (UnicodeError, ET.ParseError, json.JSONDecodeError, RecursionError):
        raise ValueError("Malformed QA report") from None
    if not rows:
        raise ValueError("No test results in report")
    return rows
