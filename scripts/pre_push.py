"""Validate the actual outbound commit, once, before Git sends any objects."""
import os
import re
import subprocess
import sys

from ci_scope import docs_only


def git(*args):
    return subprocess.check_output(["git", *args])


def commit(ref):
    # An old tip advertised by the remote may be missing from this checkout.
    result = subprocess.run(["git", "rev-parse", "--quiet", "--verify", "--end-of-options",
                             ref + "^{commit}"], stdout=subprocess.PIPE)
    return result.stdout.decode().strip() if result.returncode == 0 else None


def require_clean(head):
    if commit("HEAD") != head or git("status", "--porcelain", "--untracked-files=normal"):
        raise ValueError("Commit or stash local changes and validate the checked-out commit again.")


def validate(remote, updates):
    bases = set()
    head = commit("HEAD")
    for update in updates:
        _, tip, _, old = update.split()
        if not re.fullmatch(r"(?:[a-f0-9]{40}|[a-f0-9]{64})", tip) or not re.fullmatch(
                rf"[a-f0-9]{{{len(tip)}}}", old):
            raise ValueError("Invalid pre-push object ID.")
        if not tip.strip("0"):  # A ref deletion sends no objects.
            continue
        if not head or commit(tip) != head:
            raise ValueError("Check out each outgoing commit and push different tips separately.")
        # The revision diff omits annotated tag messages, including nested tags.
        while tip != head:
            tag = git("cat-file", "tag", tip)
            subprocess.run(["gitleaks", "stdin", "--redact", "--no-banner"],
                           input=tag, check=True)
            tip = tag.splitlines()[0].removeprefix(b"object ").decode("ascii")
        if old.strip("0"):
            bases.add(commit(old))
        else:
            bases.add(commit("refs/remotes/origin/main") if remote == "origin" else None)

    if not bases:
        return
    require_clean(head)
    if git("rev-parse", "--is-shallow-repository").strip() == b"true":
        raise ValueError("Fetch the complete Git history before running the outgoing secret scan.")
    only_docs = True
    for base in bases:
        # Scan every intermediate commit, even when its changes were later reverted.
        revisions = f"{base}..{head}" if base else head
        subprocess.run(["gitleaks", "git", "--redact", "--no-banner",
                        f"--log-opts=--diff-merges=first-parent {revisions}", "."], check=True)
        if not base or subprocess.run(["git", "merge-base", "--is-ancestor", base, head]).returncode:
            # Including history rewrites, prefer a complete check when the
            # previous release of the branch is not the tested tip's ancestor.
            only_docs = False
        elif only_docs:
            names = git("diff", "--name-only", "--no-renames", "-z", base, head, "--")
            only_docs = bool(names) and docs_only(os.fsdecode(p) for p in names.split(b"\0") if p)

    env = {**os.environ, "ILLAMHELP_DOCS_ONLY": "1" if only_docs else "0"}
    subprocess.run(["bash", "scripts/validate-push.sh"], env=env, check=True)
    require_clean(head)


if __name__ == "__main__":
    os.environ["GIT_NO_REPLACE_OBJECTS"] = "1"
    try:
        validate(sys.argv[1], sys.stdin)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"Push blocked. {error}", file=sys.stderr)
        sys.exit(1)
