"""LNG-004. Build checks run inside the existing QA job and publish no resources."""
import json
from pathlib import Path
import shutil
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
                 "mobile/src/AccountDeletionCard.tsx", "web/src/app/(mui)/delete-account/page.tsx",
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

    def test_reject_drift_in_delivery_files_without_logging_copy(self):  # TC-LNG-004-A
        with TemporaryDirectory() as folder:
            root = Path(folder)
            for path in ("packages/shared-types/src/messages",
                         "infra/keycloak/themes/illamhelp/login/messages"):
                shutil.copytree(ROOT / path, root / path)
            src = root / "packages/shared-types/messages/en-IN.json"
            src.parent.mkdir()
            shutil.copyfile(ROOT / "packages/shared-types/messages/en-IN.json", src)
            script = root / "scripts/language_messages.mjs"
            script.parent.mkdir()
            shutil.copyfile(ROOT / "scripts/language_messages.mjs", script)
            marker = "private-marker"

            def check(mode, fails, *args):
                result = subprocess.run(["node", script, mode, *args], cwd=root, capture_output=True,
                                        text=True, timeout=20)
                self.assertNotIn(marker, result.stdout + result.stderr)
                self.assertEqual(result.returncode, 1 if fails else 0)
                if fails:
                    self.assertIn("Message catalogue rejected:", result.stderr)
                elif mode == "--fingerprint":
                    self.assertRegex(result.stdout, r"^[a-f0-9]{64}\n\Z")
                    return result.stdout.strip()
                else:
                    self.assertIn("No release approval.", result.stdout)

            check("--check", False)
            check("--complete", True)
            reviewed = check("--fingerprint", False)
            check("--expect", False, reviewed)
            check("--expect", True)
            check("--expect", True, marker)
            check("--expect", True, reviewed, marker)
            check("--check", True, "--expect", marker)
            target = root / "packages/shared-types/src/messages"
            issuer = root / "infra/keycloak/themes/illamhelp/login/messages"
            for name in [target / "deletion.ts", target / "deletionRecovery.ts",
                         issuer / "messages_en.properties", target / "unknown.ts",
                         issuer / "messages_fr.properties", src.with_name("hi_IN.json")]:
                with self.subTest(path=name.name):
                    prior = name.read_bytes() if name.exists() else None
                    name.write_text(marker, encoding="utf-8")
                    check("--check", True)
                    check("--fingerprint", True)
                    if prior is None:
                        name.unlink()
                    else:
                        name.write_bytes(prior)

            original = src.read_text(encoding="utf-8")
            for replacement in [marker, "⟦" + marker + "⟧"]:
                source = json.loads(original)
                source["identity"]["password"] = replacement
                src.write_text(json.dumps(source, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                check("--check", True)
                if replacement != marker:
                    check("--write", True)
            src.write_text(original, encoding="utf-8")
            check("--check", False)
            # An internally consistent build may still contain the wrong reviewed copy.
            source = json.loads(original)
            source["deletion"]["webSummary"] = marker
            src.write_text(json.dumps(source, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            check("--write", False)
            check("--check", False)
            check("--expect", True, reviewed)
            self.assertNotEqual(check("--fingerprint", False), reviewed)
            src.write_text(original, encoding="utf-8")
            check("--write", False)
            check("--expect", False, reviewed)
            formatter = target / "format.ts"
            formatter.write_text("// " + marker, encoding="utf-8")
            check("--expect", True, reviewed)

    def test_message_formatter(self):  # TC-LNG-004-B
        self.run_case("format")

    def test_whole_counts_for_every_locale_without_device_intl(self):  # TC-LNG-004-B
        self.run_case("integers")

    def test_deletion_guard(self):  # TC-LNG-004-E
        self.run_case("deletion")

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
