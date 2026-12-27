"""LNG-004. Build checks run inside the existing QA job and publish no resources."""
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest

from scripts import language_inventory as inventory

ROOT = Path(__file__).resolve().parents[2]


class MessageBuildTest(unittest.TestCase):
    def run_case(self, name):
        subprocess.run(["node", "tests/qa/language_messages.mjs", name], cwd=ROOT, check=True)

    def test_source_contract(self):  # TC-LNG-004-A
        subprocess.run(["node", "scripts/language_messages.mjs", "--check"], cwd=ROOT, check=True)
        self.run_case("contract")
        # Once a component has moved completely, forbid drifting back to inline wording.
        paths = ["web/src/app/auth/login/LoginForm.tsx", "web/src/app/auth/GoogleSignInLink.tsx",
                 "web/src/app/auth/FacebookSignInLink.tsx", "admin/src/app/auth/login/page.tsx",
                 "mobile/src/screens/HostedAuthButtons.tsx", "mobile/src/screens/NotificationsScreen.tsx",
                 "web/src/app/(mui)/notifications/page.tsx", "web/src/lib/use-alerts.ts",
                 "web/src/lib/use-alerts-inbox.ts", "packages/shared-types/src/unread-count.ts"]
        remaining = {r.file for r in inventory.client_records(paths) if r.kind != "protocol"}
        self.assertFalse(remaining, f"Review new inline messages in {sorted(remaining)}")
        labels = inventory.client_records(["packages/shared-types/src/alerts-ui.ts"])
        self.assertEqual([label.text for label in labels if label.kind != "protocol"], ["IllamHelp"])
        # These entry points run on sign-in. Loading the inbox copy here also ships it there.
        for path in ["web/src/lib/use-alerts.ts", "packages/shared-types/src/unread-count.ts",
                     "web/src/components/NavBar.tsx", "web/src/lib/api.ts"]:
            source = (ROOT / path).read_text(encoding="utf-8")
            self.assertNotIn("/messages/alerts", source)
            self.assertNotIn("use-alerts-inbox", source)

    def test_message_formatter(self):  # TC-LNG-004-B
        self.run_case("format")

    def test_built_pseudolocales(self):  # TC-LNG-004-C
        self.run_case("pseudo")

    def test_check_cannot_silently_skip_a_symlinked_entry_point(self):
        with TemporaryDirectory() as folder:
            entry = Path(folder) / "messages.mjs"
            entry.symlink_to(ROOT / "scripts/language_messages.mjs")
            valid = subprocess.run(["node", entry, "--check"], capture_output=True, text=True, timeout=20)
            self.assertEqual(valid.returncode, 0, valid.stderr)
            self.assertIn("No release approval.", valid.stdout)
            invalid = subprocess.run(["node", entry, "--invalid"], capture_output=True, text=True, timeout=20)
            self.assertEqual(invalid.returncode, 1)
            self.assertIn("unknown mode", invalid.stderr)
