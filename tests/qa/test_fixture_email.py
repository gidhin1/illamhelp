"""Run the offline verification-link tests in the shared CI and pre-push QA suite."""
import os
from pathlib import Path
import subprocess
import unittest


class FixtureEmailTest(unittest.TestCase):
    def test_local_verification_links(self):
        subprocess.run(["node", "--test", "tests/fixtures/verify-email.test.mjs"],
                       cwd=Path(__file__).resolve().parents[2], env={"PATH": os.environ["PATH"]},
                       check=True, timeout=30)
