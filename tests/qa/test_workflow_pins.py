"""STD-007 regression checks for the repository's block-style workflow steps."""
from pathlib import Path
import re
import unittest


WORKFLOWS = Path(__file__).resolve().parents[2] / ".github/workflows"


def unpinned_references(source):
    """Report external uses without an immutable reference. Review changes to the digest separately."""
    for number, line in enumerate(source.splitlines(), 1):
        step = line.split("#", 1)[0]
        match = re.search(r"""(?:^|[\s{,])["']?uses["']?\s*:\s*(.*)""", step)
        if not match:
            continue
        ref = match[1].strip().strip("'\"")
        if ref.startswith("./"):
            continue
        if ref.startswith("docker://"):
            pinned = re.fullmatch(r"docker://[^@\s]+@sha256:[a-f0-9]{64}", ref)
        else:
            pinned = re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_./-]+@[a-f0-9]{40}", ref)
        if not pinned:
            yield number


class WorkflowPinsTest(unittest.TestCase):
    def test_external_actions_use_immutable_references(self):  # TC-STD-007-A
        paths = sorted(WORKFLOWS.glob("*.yml")) + sorted(WORKFLOWS.glob("*.yaml"))
        self.assertIn(WORKFLOWS / "ci.yml", paths)
        for path in paths:
            with self.subTest(workflow=path.name):
                self.assertEqual(list(unpinned_references(path.read_text(encoding="utf-8"))), [])

    def test_tag_branch_and_partial_hash_are_detected(self):
        for reference in ("v7.0.1", "main", "abcd123", "f" * 39, "f" * 41):
            for line in (f"  - uses: actions/checkout@{reference} # reviewed",
                         f"    uses: 'org/repo/.github/workflows/build.yml@{reference}'"):
                self.assertEqual(list(unpinned_references(line)), [1])
        self.assertEqual(list(unpinned_references("  uses: docker://image:latest")), [1])

    def test_pinned_and_local_steps_are_accepted(self):
        source = f"""
          - uses: actions/checkout@{'f' * 40} # release
          - uses: ./local
          - uses: docker://registry/image@sha256:{'0' * 64}
          # uses: org/tool@main
        """
        self.assertEqual(list(unpinned_references(source)), [])
