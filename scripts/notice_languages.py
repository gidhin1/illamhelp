"""Check the proposed LNG-002 notice scope. Never authorise collection."""
import csv
from dataclasses import dataclass
from hashlib import sha256

if __package__:
    from . import privacy_register as register
else:
    import privacy_register as register


DIRECTORY = register.ROOT / "docs/privacy"
COLUMNS = "class_id owner purpose authority origin route point evidence copies".split()
# Language choices, independent of the application menu. Script review is still required.
LANGUAGES = frozenset("en as bn brx doi gu hi kn ks kok mai ml mni mr ne or pa sa sat sd ta te ur".split())


def read_scope():
    with (DIRECTORY / "language-purposes.csv").open(encoding="utf-8", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        if reader.fieldnames != COLUMNS:
            raise ValueError("Unexpected notice register columns")
        return list(reader)


def validate(tables, rows):
    seen = set()
    for row in rows:
        if row.keys() != set(COLUMNS) or any(
            not value or value.strip() != value or value.lower() in {"tbd", "?", "-"}
            for value in row.values()
        ):
            raise ValueError("Missing or malformed notice entry")
        key = row["class_id"]
        if key in seen or key not in tables["classes"]:
            raise ValueError(f"Duplicate or unknown notice class {key}")
        seen.add(key)
        if any(row[k] != tables["classes"][key][k] for k in ("owner", "purpose", "authority", "origin")):
            raise ValueError(f"Recheck notice scope for {key}")
        routes = {"operational": {"aggregate"}, "build": {"workforce"}}.get(key, {"direct", "inherited"})
        if row["route"] not in routes:
            raise ValueError(f"Invalid access route for {key}")
        copies = row["copies"].split()
        expected = {k for k, v in tables["copies"].items() if v["class_id"] == key}
        if len(copies) != len(set(copies)):
            raise ValueError(f"Duplicate notice copy for {key}")
        register.require_exact(f"Notice copies for {key}", set(copies), expected)
    register.require_exact("Notice classes", seen, set(tables["classes"]))


@dataclass(frozen=True)
class Review:
    purpose: str
    document: str
    language: str
    source_digest: str
    text_digest: str


def consent_example(purpose, choice, shown, sources, texts, reviews, *, online, confirmed):
    """Synthetic example. Reviews represent trusted approvals. Confirmed binds one positive action."""
    if not purpose or choice not in LANGUAGES or online is not True:
        return False
    selected = set()
    for document in ("notice", "request"):
        source = sources.get(document)
        if not source or not source.strip():
            return False
        if shown.get(document) != texts.get((document, choice)):
            return False
        digest = sha256(source).hexdigest()
        for language in LANGUAGES:
            text = texts.get((document, language))
            if not text or not text.strip():
                return False
            review = Review(purpose, document, language, digest, sha256(text).hexdigest())
            if review not in reviews:
                return False
            if language == choice:
                selected.add(review)
    return selected == confirmed


def main():
    tables = register.load(DIRECTORY)
    register.validate(tables)
    validate(tables, read_scope())
    print(f"Checked {len(tables['classes'])} purposes, {len(tables['copies'])} copies. "
          f"{len(LANGUAGES)} planned notice languages. First collection on hold. "
          "Translations and legal approval remain unverified.")


if __name__ == "__main__":
    main()
