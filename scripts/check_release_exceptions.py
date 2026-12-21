"""Require an exception-free infrastructure scan policy before publication."""
import os
from pathlib import Path
import stat
import subprocess


POLICY = Path("infra/trivy-image-exceptions.txt")


def git(*args):
    return subprocess.check_output(["git", "--no-replace-objects", *args], stderr=subprocess.DEVNULL)


def check():
    if git("rev-parse", "HEAD").decode().strip() != os.environ.get("GITHUB_SHA"):
        raise SystemExit("Publication blocked. Check out the exact workflow commit.")
    mode = POLICY.lstat().st_mode
    if POLICY.parent.is_symlink() or not stat.S_ISREG(mode) or not mode & 0o444:
        raise SystemExit("Publication blocked. Expected a readable regular exception file.")
    # Compare raw bytes even if Git has marked the working file assume-unchanged.
    policy = POLICY.read_bytes()
    if policy != git("cat-file", "blob", f"HEAD:{POLICY}"):
        raise SystemExit("Publication blocked. Infrastructure exception policy changed after checkout.")
    for line in policy.replace(b"\r\n", b"\n").split(b"\n"):
        if not line.isascii() or any(c != 9 and not 32 <= c <= 126 for c in line):
            raise SystemExit("Publication blocked. Invalid infrastructure exception policy.")
        line = line.lstrip(b" \t")
        if line and not line.startswith(b"#"):
            raise SystemExit("Publication blocked. Remove all infrastructure exceptions and rescan.")


if __name__ == "__main__":
    try:
        check()
    except (OSError, subprocess.CalledProcessError):
        raise SystemExit("Publication blocked. Cannot verify the infrastructure exception policy.") from None
