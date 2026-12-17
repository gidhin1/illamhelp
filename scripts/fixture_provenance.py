"""Validate a labelled corpus against the independent review and withdrawal register."""
import argparse
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import unicodedata
from urllib.parse import unquote
from zoneinfo import ZoneInfo

if __package__:
    from . import privacy_register
else:
    import privacy_register


PURPOSES = {"moderation", "discover", "job-search"}
DIGEST = re.compile(r"[a-f0-9]{64}")
ALIAS = re.compile(r"[a-z][a-z0-9_-]{1,63}")
PROOF = re.compile(r"evidence-[a-z0-9-]{6,64}")
# Check the common ways a contact, national ID, secret or a private link is
# pasted into a result. Opaque fingerprints and UTC timestamps are allowed.
PRIVATE = re.compile(
    r"[^\s@]{1,64}@[^\s@]{1,128}\.[^\s@]+|\b[A-Z]{5}[0-9]{4}[A-Z]\b|"
    r"(?<!\w)\+?\d(?:[ ().-]*\d){9,14}(?!\w)|"
    r"\bbearer\s+\S+|\bx-amz-(?:signature|credential|security-token)\b|"
    r"\b(?:otp|password|access[_-]?token|refresh[_-]?token|authorization|cookie)\s*[:=]\s*\S+|"
    r"\beyJ[\w-]+\.[\w-]+\.[\w-]+|data:[^,\s]+;base64,",
    re.IGNORECASE,
)


def check_redacted(values):
    for value in values:
        if not isinstance(value, str) or len(value) > 8192:
            raise ValueError("Supply short redacted QA references only")
        text = unicodedata.normalize("NFKC", unquote(value))
        if PRIVATE.search(text):
            raise ValueError("Remove sensitive data from QA evidence and use a restricted reference")


def _unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate fixture field")
    return obj


def read_bytes(path):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 32 * 1024 * 1024:
        raise ValueError("Unsafe evaluation input")
    return path.read_bytes()


def read(path):
    return json.loads(read_bytes(path), object_pairs_hook=_unique)


def private_output(path):
    return os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600),
                     "w", newline="", encoding="utf-8")


def fingerprint(data, manifest):
    """Bind independent review to all judgements and the complete source family."""
    return hashlib.sha256(json.dumps([data, manifest], sort_keys=True, separators=(",", ":"),
                                     allow_nan=False).encode()).hexdigest()


def _fields(row, expected):
    if not isinstance(row, dict) or row.keys() != set(expected.split()):
        raise ValueError("Unexpected or missing fields in fixture register")


def _reference(value, pattern):
    if not isinstance(value, str) or not pattern.fullmatch(value):
        raise ValueError("Supply opaque fixture references only")
    if pattern is not DIGEST:
        check_redacted([value])
    return value


def _live_review(register, digest, preparer):
    _fields(register, "reviews withdrawn")
    if not isinstance(register["reviews"], list) or not isinstance(register["withdrawn"], list):
        raise ValueError("Invalid review register")
    withdrawn = {_reference(key, DIGEST) for key in register["withdrawn"]}
    found = set()
    for review in register["reviews"]:
        _fields(review, "digest reviewers approval")
        key = _reference(review["digest"], DIGEST)
        if key in found:
            raise ValueError("Conflicting review records")
        found.add(key)
        if key == digest:
            _reference(review["approval"], PROOF)
            actors = review["reviewers"]
            if not isinstance(actors, list) or len(actors) < 2 or preparer in actors or (
                    len({_reference(actor, ALIAS) for actor in actors}) != len(actors)):
                raise ValueError("Require two independent reviewers outside preparation")
    if digest not in found or digest in withdrawn:
        raise ValueError("No current independent approval for this exact corpus")
    return withdrawn


def _family(source):
    _fields(source, "id split origin provenance sha256 derivatives")
    if not isinstance(source["derivatives"], list):
        raise ValueError("Supply the full list of derived assets")
    yield _reference(source["sha256"], DIGEST)
    for item in source["derivatives"]:
        _fields(item, "kind sha256")
        if item["kind"] not in ("frame", "label", "clip", "transcript", "variant", "feature"):
            raise ValueError("Unrecognized derivative")
        yield _reference(item["sha256"], DIGEST)


def withdrawal_scope(requests, manifests):
    """Trace an asset through every split, including descendants copied as new roots."""
    if not isinstance(requests, list) or not requests:
        raise ValueError("Supply the withdrawal fingerprints")
    links = {}
    for manifest in manifests:
        for source in manifest["sources"]:
            root, *children = _family(source)
            links.setdefault(root, set()).update(children)
            for child in children:
                links.setdefault(child, set()).add(root)
    pending = {_reference(key, DIGEST) for key in requests}
    if pending - links.keys():
        raise ValueError("Unknown source family. Keep the withdrawal open.")
    affected = set()
    while pending:
        key = pending.pop()
        affected.add(key)
        pending.update(links[key] - affected)
    return sorted(affected)


def approve(data, purpose, sample_ids, manifest, register):
    """Reject an entire split on withdrawal. Never silently change a test denominator."""
    _fields(manifest, "purpose prepared_by sources")
    if purpose not in PURPOSES or manifest["purpose"] != purpose:
        raise ValueError("Unapproved fixture purpose")
    digest = fingerprint(data, manifest)
    withdrawn = _live_review(register, digest, _reference(manifest["prepared_by"], ALIAS))
    if not isinstance(manifest["sources"], list) or not manifest["sources"]:
        raise ValueError("Missing fixture lineage")
    ids, assets, origins = set(), set(), set()
    for source in manifest["sources"]:
        family = list(_family(source))
        key = _reference(source["id"], ALIAS)
        _reference(source["provenance"], PROOF)
        if key in ids or source["split"] != "holdout":
            raise ValueError("Use one held-out source per sample")
        ids.add(key)
        if source["origin"] not in ("synthetic", "deidentified"):
            raise ValueError("Unapproved source class")
        origins.add(source["origin"])
        # All descendants, including a label derived from a frame, are listed
        # under the original recording. A withdrawn child excludes its family.
        for asset in family:
            if asset in withdrawn or asset in assets:
                raise ValueError("Withdrawn or overlapping source family. Quarantine this corpus.")
            assets.add(asset)
    if len(sample_ids) != len(ids) or set(sample_ids) != ids:
        raise ValueError("Every judgement needs its own approved origin")
    if "deidentified" in origins:
        tables = privacy_register.load(privacy_register.ROOT / "docs/privacy")
        privacy_register.validate(tables)
        if any(privacy_register.blockers(tables, datetime.now(ZoneInfo("Asia/Kolkata")).date())):
            raise ValueError("Collection controls pending. Use synthetic fixtures only.")
    return {"digest": digest, "samples": len(ids), "assets": len(assets), "synthetic": "synthetic" in origins}


def arguments(parser):
    parser.add_argument("--manifest", type=Path, help="Private source and derivative lineage")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--register", type=Path, help="Current independent reviews and withdrawals")
    mode.add_argument("--digest", action="store_true", help="Print only the fingerprint for independent review")


def inputs(parser, args, data):
    if not args.manifest or not (args.register or args.digest):
        parser.error("Provide --manifest and --register for external data, or --manifest and --digest to prepare review")
    manifest = read(args.manifest)
    if args.digest:
        print(fingerprint(data, manifest))
        parser.exit()
    return manifest, read(args.register)


def intake(parser, args, data, purpose, sample_ids, *, pilot=False):
    """Allow a fixed engineering regression only when no evaluation was requested."""
    if pilot and not (args.manifest or args.register or args.digest):
        return None
    return approve(data, purpose, sample_ids, *inputs(parser, args, data))


def main():
    parser = argparse.ArgumentParser(description="Prepare a restricted withdrawal list for independent review")
    parser.add_argument("--withdraw", type=Path, required=True, help="Private JSON array of source hashes")
    parser.add_argument("manifests", type=Path, nargs="+")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        affected = withdrawal_scope(read(args.withdraw), (read(path) for path in args.manifests))
        with private_output(args.output) as file:
            json.dump(affected, file)
        print(f"Trace complete for supplied manifests. Review {len(affected)} restricted fingerprints.")
    except (ValueError, KeyError, TypeError, OSError, RecursionError):
        parser.error("Withdrawal incomplete. Check sources and output destination privately.")


if __name__ == "__main__":
    main()
