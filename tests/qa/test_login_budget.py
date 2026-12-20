"""Run the production login budget evaluator checks in the regular QA suite."""
from pathlib import Path
import subprocess
import unittest


class LoginBudgetTest(unittest.TestCase):
    def test_chromium_budget_evaluator(self):  # TC-UXQ-009-A
        subprocess.run(["node", "--test", "tests/capacity/login-budget.test.mjs"],
                       cwd=Path(__file__).resolve().parents[2], check=True, timeout=30)
