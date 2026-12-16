"""Inventory the field declarations used by DAT-001 without loading any member data.

These readers accept the repository's declaration styles. Stop on unsupported shapes
so adding a new syntax cannot silently reduce the inventory.
"""
from pathlib import Path
import re


def _add(records, name, fields):
    if name in records or not fields or len(set(fields)) != len(fields):
        raise ValueError(f"Duplicate or empty record/fields in {name}")
    records[name] = fields


def _compare(surface, actual, documented):
    for name in sorted(actual.keys() | documented.keys()):
        left, right = actual.get(name, []), documented.get(name, [])
        if sorted(left) != sorted(right):
            raise ValueError(f"{surface} field drift for {name}: source {left}, register {right}")


def _sql(root):
    tables, views = {}, {}
    schema = root / "infra/db/migrations/V0001__baseline.sql"
    if list(schema.parent.glob("*.sql")) != [schema]:
        raise ValueError("Review fresh-install SQL files before changing inventory scope")
    text = re.sub(r"--[^\n]*|/\*.*?\*/|\$\$.*?\$\$|'(?:''|[^'])*'", " ", schema.read_text(encoding="utf-8"),
                  flags=re.S)
    for statement in text.lower().split(";"):
        statement = " ".join(statement.split())
        # Collapse nested expressions first. Numeric bounds, generated expressions
        # and multi-column constraints can all have commas inside parentheses.
        table = re.fullmatch(r"create table (\w+)\s*\((.*)\)", statement)
        alter = re.fullmatch(r"alter table (\w+) (.*)", statement)
        view = re.fullmatch(r"create view (\w+) as select (.*?) from (\w+) (\w+).*", statement)
        match = table or alter or view
        if not match:
            if re.match(r"(create|alter|drop) (?:\w+ )*(table|view)\b", statement):
                raise ValueError("Unsupported SQL declaration in field inventory")
            continue
        name, body = match.group(1, 2)
        while "(" in body:
            body, count = re.subn(r"\([^()]*\)", " ", body)
            if not count:
                raise ValueError(f"Unbalanced SQL expression in {name}")
        fields = []
        for fragment in body.split(","):
            part = fragment.strip()
            if view:
                if part == view[4] + ".*" and view[3] in tables:
                    fields.extend(tables[view[3]])
                elif column := re.search(r"(?:^|\s+as\s+)(?:\w+\.)?(\w+)$", part):
                    fields.append(column[1])
                else:
                    raise ValueError(f"Unsupported output in view {name}")
            elif re.match(r"(?:add )?(?:constraint|primary key|unique|check|foreign key)\b", part):
                continue
            elif column := re.match((r"add column " if alter else "") + r"(\w+)\s+\w+", part):
                fields.append(column[1])
            else:
                raise ValueError(f"Unsupported SQL column in {name}")
        if alter:
            if name not in tables:
                raise ValueError(f"Unknown SQL table {name}")
            fields = tables.pop(name) + fields
        _add(views if view else tables, name, fields)
    return tables, views


def _source(path):
    # Keep commas and parentheses inside quoted validation messages out of field lists.
    return re.sub(r'"(?:\\.|[^"\\])*"|//[^\n]*|/\*.*?\*/', " ", path.read_text(encoding="utf-8"),
                  flags=re.S)


def _registered(root, docs):
    java, documented, tables = {}, {}, {}
    for name, source, row in re.findall(
            r"^\| \[([\w.]+)\]\(\.\./\.\./([\w./-]+\.(?:java|sql))#L\d+\) \| (.*) \|$", docs, re.M):
        fields = re.findall(r"`(\w+)`", row.split("|")[-1])
        if source.endswith(".sql"):
            _add(tables, name, fields)
            continue
        path = root / source
        if path.stem != name.split(".")[0] or not path.resolve().is_relative_to((root / "api-java/src/main/java").resolve()):
            raise ValueError(f"Unexpected Java source for {name}")
        _add(documented, name, fields)
        text = re.sub(r"@[\w.]+(?:\([^()]*\))?|<[^<>]*>", "", _source(path))
        declarations = re.findall(r"\brecord\s+" + re.escape(name.split(".")[-1]) + r"\s*\(([^()]*)\)", text)
        if len(declarations) != 1:
            raise ValueError(f"Missing or ambiguous Java record {name}")
        actual = []
        for component in declarations[0].split(","):
            column = re.fullmatch(r"\s*[\w.\[\]]+\s+(\w+)\s*", component)
            if not column:
                raise ValueError(f"Unsupported component in Java record {name}")
            actual.append(column[1])
        _add(java, name, actual)
    for controller in (root / "api-java/src/main/java").rglob("*Controller.java"):
        for record in re.findall(r"\bpublic\s+record\s+(\w+)", _source(controller)):
            if f"{controller.stem}.{record}" not in java:
                raise ValueError(f"Undocumented controller record {controller.stem}.{record}")
    _compare("HTTP", java, documented)
    return java, tables


def _proto(directory):
    messages = {}
    for path in sorted(directory.rglob("*.proto")):
        source = _source(path)
        blocks = re.findall(r"\bmessage\s+(\w+)\s*\{([^{}]*)}", source)
        if len(blocks) != len(re.findall(r"\bmessage\s+\w+\s*\{", source)):
            raise ValueError(f"Unsupported nested protobuf declaration in {path.name}")
        for name, body in blocks:
            fields, numbers = [], set()
            for line in body.split(";"):
                if not line.strip():
                    continue
                field = re.fullmatch(r"\s*(?:repeated\s+|optional\s+)?(?:[\w.]+|map<[^>]+>)\s+"
                                     r"(\w+)\s*=\s*(\d+)\s*", line)
                if not field or field[2] in numbers:
                    raise ValueError(f"Unsupported or duplicate protobuf field in {name}")
                fields.append(field[1])
                numbers.add(field[2])
            _add(messages, name, fields)
    return messages


def inventory(root: Path) -> set[tuple[str, str, str]]:
    """Return surface, record and field triples after matching the BRD to source."""
    docs = (root / "docs/brd/contracts.md").read_text(encoding="utf-8")
    tables, views = _sql(root)
    java, documented = _registered(root, docs)
    _compare("SQL", tables, documented)
    rpc = _proto(root / "api-java/src/main/protobuf")
    events = _proto(root / "proto/internal/events")
    media = docs.split("## Media RPCs and direct transfer")[-1].split("## Storage vocabulary")[0]
    records = {}
    for name, row in re.findall(r"^\| `([\w.]+)` \| ([^|]*)\|", media, re.M):
        if "." in name:
            name = name.split(".")[-1] + "Request"
        _add(records, name, re.findall(r"`(\w+)`", row))
    _compare("RPC", rpc, records)
    surfaces = {"sql": tables, "view": views, "http": java, "rpc": rpc, "event": events}
    if not all(surfaces.values()):
        raise ValueError("Missing field inventory surface")
    return {(s, r, f) for s, records in surfaces.items() for r, fields in records.items() for f in fields}
