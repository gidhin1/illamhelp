"""Validate the English glossary and reconcile restricted LNG-003 review references offline."""
import argparse
import csv
from pathlib import Path
import re

if __package__:
    from . import fixture_provenance as evidence
else:
    import fixture_provenance as evidence


DIRECTORY = Path(__file__).resolve().parents[1] / "docs/language"
LOCALES = set("en-IN hi-IN bn-IN mr-IN te-IN ta-IN gu-IN ur-IN kn-IN or-IN ml-IN".split())
MESSAGE = re.compile(r"[a-z][a-z0-9_.-]{0,127}")


def rows(path, columns):
    with path.open(encoding="utf-8", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        if reader.fieldnames != columns.split():
            raise ValueError("Unexpected language register columns")
        result = {}
        for row in reader:
            if None in row or any(not v or v.strip() != v for v in row.values()):
                raise ValueError(f"Empty or malformed cell at row {reader.line_num}")
            key = row[reader.fieldnames[0]]
            if key in result:
                raise ValueError("Duplicate language register entry")
            evidence.check_redacted(row.values())
            result[key] = row
        return result


def catalogue(directory=DIRECTORY):
    roles = rows(directory / "review-roles.csv", "locale language preparation independent_review focus")
    if roles.keys() != LOCALES or any(r["preparation"] == r["independent_review"] for r in roles.values()):
        raise ValueError("Each launch locale requires separate preparation and review roles")
    terms = rows(directory / "glossary.csv", "key label meaning example avoid specialist requirement")
    if not terms or any(not MESSAGE.fullmatch(k) or r["specialist"] not in ("none", "trust", "counsel")
                        for k, r in terms.items()):
        raise ValueError("Invalid term or specialist")
    return terms


def fields(row, expected):
    if not isinstance(row, dict) or row.keys() != set(expected):
        raise ValueError("Missing or unexpected review fields")


def reference(value, pattern):
    if not isinstance(value, str) or not pattern.fullmatch(value):
        raise ValueError("Invalid review reference")
    if pattern is not evidence.DIGEST:
        evidence.check_redacted([value])


def source_digest(source, glossary):
    """Invalidate only batches that depend on the changed meaning or source."""
    if not isinstance(source, dict) or not source:
        raise ValueError("An independent source manifest is required")
    used = {}
    for key, row in source.items():
        reference(key, MESSAGE)
        fields(row, ("digest", "terms", "risk"))
        reference(row["digest"], evidence.DIGEST)
        terms = row["terms"]
        if not isinstance(terms, list) or not terms or any(
                not isinstance(t, str) or t not in glossary for t in terms) or len(terms) != len(set(terms)):
            raise ValueError("Map each meaning to a distinct reviewed term")
        if row["risk"] not in ("standard", "high", "critical"):
            raise ValueError("Unknown risk")
        used.update({t: glossary[t] for t in terms})
    return evidence.fingerprint(source, used)


def draft_digest(source, glossary, draft):
    fields(draft, ("source", "locale", "preparer", "origin", "targets"))
    if draft["source"] != source_digest(source, glossary):
        raise ValueError("Source or glossary changed. Reconcile translations first.")
    if draft["locale"] not in LOCALES or draft["origin"] not in ("human", "ai-assisted"):
        raise ValueError("Require a supported locale and human preparation")
    reference(draft["preparer"], evidence.ALIAS)
    fields(draft["targets"], source)
    for digest in draft["targets"].values():
        reference(digest, evidence.DIGEST)
    return evidence.fingerprint(draft, "language-review")


def reconcile(source, glossary, draft, review):
    """Check metadata consistency only. The custodian authenticates people and evidence."""
    fields(review, ("digest", "readback", "decisions"))
    if review["digest"] != draft_digest(source, glossary, draft):
        raise ValueError("Review does not match this draft")
    if review["readback"] != {k: r["terms"] for k, r in source.items()}:
        raise ValueError("Independent meaning check failed")
    roles = {"preparer", "reviewer"}
    for row in source.values():
        roles.update(glossary[t]["specialist"] for t in row["terms"])
        if row["risk"] == "critical" and all(glossary[t]["specialist"] == "none" for t in row["terms"]):
            roles.add("trust")
    roles.discard("none")
    fields(review["decisions"], roles)
    actors, proofs = set(), set()
    for role, signoff in review["decisions"].items():
        fields(signoff, ("actor", "decision", "proof", "digest"))
        if signoff["digest"] != review["digest"]:
            raise ValueError("Decision covers a different draft")
        actor, proof = signoff["actor"], signoff["proof"]
        reference(actor, evidence.ALIAS)
        reference(proof, evidence.PROOF)
        if signoff["decision"] != "approve" or (role == "preparer" and actor != draft["preparer"]):
            raise ValueError("Missing affirmative decision from the required actor")
        if actor in actors or proof in proofs:
            raise ValueError("Independent actors and distinct evidence required")
        actors.add(actor)
        proofs.add(proof)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, help="Current restricted source manifest")
    parser.add_argument("--draft", type=Path, help="Prepared translation manifest")
    parser.add_argument("--review", type=Path, help="Current independent decision register")
    args = parser.parse_args()
    if (args.review and not args.draft) or (args.draft and not args.source):
        parser.error("Supply --source before --draft and both before --review")
    try:
        glossary = catalogue()
        if not args.source:
            print(f"Checked {len(glossary)} English terms and {len(LOCALES)} locale role pairs. No approvals asserted.")
            return
        source = evidence.read(args.source)
        if not args.draft:
            print(source_digest(source, glossary))
            return
        draft = evidence.read(args.draft)
        if not args.review:
            print(draft_digest(source, glossary, draft))
            return
        reconcile(source, glossary, draft, evidence.read(args.review))
        print("Evidence references agree. Human sign-off and release decisions remain external.")
    except (ValueError, TypeError, OSError, csv.Error, RecursionError):
        parser.error("Language intake incomplete. Check the private inputs, meanings and independent decisions.")


if __name__ == "__main__":
    main()
