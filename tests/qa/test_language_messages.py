"""LNG-004. Build checks run inside the existing QA job and publish no resources."""
from hashlib import sha256
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest

from scripts import language_inventory as inventory
from scripts.language_review import LOCALES

ROOT = Path(__file__).resolve().parents[2]
SOURCE = "packages/shared-types/messages/en-IN.json"
MODULES = "packages/shared-types/src/messages"
LOGIN = "charts/illamhelp-local-infra/files/keycloak/themes/illamhelp/login"
ISSUER = LOGIN + "/messages"
SCRIPT = "scripts/language_messages.mjs"


def copy_build(root):
    for path in (MODULES, LOGIN):
        shutil.copytree(ROOT / path, root / path)
    for path in (SOURCE, SCRIPT):
        (root / path).parent.mkdir(parents=True)
        shutil.copyfile(ROOT / path, root / path)


class MessageBuildTest(unittest.TestCase):
    def run_case(self, name):
        subprocess.run(["node", "tests/qa/language_messages.mjs", name], cwd=ROOT, check=True)

    def test_source_contract(self):  # TC-LNG-004-A
        subprocess.run(["node", "scripts/language_messages.mjs", "--check"], cwd=ROOT, check=True)
        self.run_case("contract")
        # Once a component has moved completely, forbid drifting back to inline wording.
        paths = ["web/src/app/auth/login/LoginForm.tsx", "web/src/app/auth/GoogleSignInLink.tsx",
                 "web/src/app/auth/FacebookSignInLink.tsx", "admin/src/app/auth/login/page.tsx",
                 "web/src/components/session/RequireSession.tsx", "web/src/components/session/IdentityRecovery.tsx",
                 "admin/src/components/session/RequireAdminSession.tsx", "admin/src/components/session/staff-copy.tsx",
                 "admin/src/components/session/SessionProvider.tsx", "admin/src/app/layout.tsx",
                 "admin/src/app/page.tsx", "admin/src/app/not-found.tsx", "admin/src/app/audit/page.tsx",
                 "admin/src/app/moderation/page.tsx", "admin/src/app/verifications/page.tsx", "admin/src/app/safety/page.tsx",
                 "admin/src/components/ui/ReviewMediaPreview.tsx", "admin/src/components/ui/ReviewWorkspace.tsx",
                 "admin/src/components/ui/VisibleRows.tsx", "admin/src/lib/review.ts", "admin/src/lib/api.ts",
                 "admin/src/lib/staff-queue.ts", "admin/src/lib/staff-wording.ts",
                 "admin/src/components/PageShell.tsx", "web/src/components/PageShell.tsx",
                 "mobile/App.tsx", "packages/shared-types/src/sign-in.ts",
                 "mobile/src/AccountDeletionCard.tsx", "web/src/app/(mui)/delete-account/page.tsx",
                 "mobile/src/screens/MemberOnboardingScreen.tsx",
                 "web/src/app/(mui)/auth/register/RegisterForm.tsx", "packages/shared-types/src/registration.ts",
                 "mobile/src/screens/HostedAuthButtons.tsx", "mobile/src/screens/NotificationsScreen.tsx",
                 "web/src/app/(mui)/notifications/page.tsx", "web/src/lib/use-alerts.ts",
                 "web/src/lib/use-alerts-inbox.ts", "packages/shared-types/src/unread-count.ts"]
        paths += ["web/src/app/(mui)/jobs/JobsWorkspace.tsx", "web/src/app/(mui)/jobs/[id]/page.tsx",
                  "web/src/app/(mui)/jobs/[id]/JobAddressPanel.tsx", "mobile/src/JobAddressPanel.tsx",
                  "packages/shared-types/src/job-address.ts",
                  "mobile/src/screens/JobsScreen.tsx", "web/src/components/session/RequireJobMessages.tsx",
                  "mobile/src/RequireJobMessages.tsx", "packages/shared-types/src/job-copy.ts",
                  "packages/shared-types/src/job-wording.ts", "packages/shared-types/src/booking-ui.ts",
                  "packages/shared-types/src/job-application.ts", "packages/shared-types/src/job-post.ts"]
        remaining = {r.file for r in inventory.client_records(paths) if r.kind != "protocol"}
        self.assertFalse(remaining, f"Review new inline messages in {sorted(remaining)}")
        for path in ["packages/shared-types/src/alerts-ui.ts", "web/src/app/auth/onboarding/page.tsx",
                     "mobile/src/screens/AuthScreen.tsx"]:
            labels = inventory.client_records([path])
            self.assertEqual([label.text for label in labels if label.kind != "protocol"], ["IllamHelp"])
        # Only the wordmark and its decorative initials remain in the navigation shells.
        for path, branding in {
            "mobile/src/navigation/MobileShell.tsx": {"IllamHelp"},
            "web/src/components/NavBar.tsx": {"IllamHelp", "I"},
            "admin/src/components/NavBar.tsx": {"A"},
        }.items():
            self.assertEqual({r.text.strip() for r in inventory.client_records([path]) if r.kind != "protocol"},
                             branding, path)
        # These entry points run on sign-in. Loading the inbox copy here also ships it there.
        for path in ["web/src/lib/use-alerts.ts", "packages/shared-types/src/unread-count.ts",
                     "web/src/components/NavBar.tsx", "web/src/lib/api.ts"]:
            source = (ROOT / path).read_text(encoding="utf-8")
            self.assertNotIn("/messages/alerts", source)
            self.assertNotIn("use-alerts-inbox", source)

    def test_reject_drift_in_delivery_files_without_logging_copy(self):  # TC-LNG-004-A
        with TemporaryDirectory() as folder:
            root = Path(folder)
            copy_build(root)
            src = root / SOURCE
            script = root / SCRIPT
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
            target = root / MODULES
            issuer = root / ISSUER
            for name in [target / "deletion.ts", target / "deletionRecovery.ts",
                         target / "onboarding.ts", target / "onboardingRecovery.ts",
                         target / "registration.ts", target / "registrationRecovery.ts", target / "nativeWelcome.ts",
                         target / "identityRecovery.ts", target / "nativeIdentityRecovery.ts", target / "staffRecovery.ts",
                         target / "staffTools.ts", target / "staffToolsRecovery.ts", target / "staffDashboard.ts",
                         target / "staffModeration.ts", target / "staffVerification.ts", target / "staffAudit.ts",
                         target / "jobCommon.ts", target / "jobLists.ts", target / "jobDetails.ts",
                         target / "jobBooking.ts", target / "jobRecovery.ts", target / "jobNative.ts",
                         issuer / "messages_en.properties", root / LOGIN / "theme.properties",
                         root / LOGIN / "login.ftl", target / "unknown.ts",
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

    def test_sensitive_guards(self):  # TC-LNG-004-E
        self.run_case("sensitive")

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


def canonical(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()


def digest(value):
    return sha256(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


class PrivateBundleTest(unittest.TestCase):
    """TC-LNG-004-A. Disposable compiler inputs only. No reviews or approvals."""
    marker = "private-marker"

    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        copy_build(self.root)
        self.bundles = self.root / "reports/qa/private/language-coverage/bundles"
        self.english = json.loads((self.root / SOURCE).read_bytes())

        def synthetic(value):
            if isinstance(value, dict):
                return {k: synthetic(v) for k, v in value.items()}
            return self.marker + " परीक्षण " + value

        self.candidate = {"locale": "hi-IN", "source": digest(self.english), "messages": synthetic(self.english)}

    def cli(self, *args, data=b"", fails=False):
        result = subprocess.run(["node", SCRIPT, *args], cwd=self.root, capture_output=True,
                                input=data, timeout=20)
        for private in (self.marker, "परीक्षण", self.root.name, "language-coverage"):
            self.assertFalse(private.encode() in result.stdout + result.stderr)
        self.assertEqual(result.returncode, 1 if fails else 0)
        if fails:
            self.assertEqual(result.stdout, b"")
            self.assertTrue(result.stderr)
        elif args[0] == "--review":
            self.assertEqual(result.stderr, b"")
            self.assertRegex(result.stdout, rb"^[a-f0-9]{64}\n\Z")
            return result.stdout.decode().strip()
        else:
            self.assertIn(b"No release approval.", result.stdout)

    def test_bundle_scope_and_integrity_for_all_tags(self):  # TC-LNG-004-A
        def public_files():
            return {p.relative_to(self.root).as_posix(): p.read_bytes() for p in self.root.rglob("*")
                    if p.is_file() and self.bundles not in p.parents}

        public = public_files()
        expected = set()
        for tag in sorted(LOCALES):
            with self.subTest(tag=tag):
                data = b"" if tag == "en-IN" else canonical({**self.candidate, "locale": tag})
                key = self.cli("--review", tag, data=data)
                path = self.bundles / f"{tag}-{key}.json"
                expected.add(path)
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)
                self.assertEqual(path.parent.stat().st_mode & 0o777, 0o700)
                raw = path.read_bytes()
                self.assertEqual(sha256(raw).hexdigest(), key)
                bundle = json.loads(raw)
                self.assertEqual(raw, canonical(bundle))
                messages = self.candidate["messages"] if data else self.english
                files = bundle.pop("files")
                self.assertEqual(bundle, {"locale": tag, "source": digest(self.english), "target": digest(messages)})
                issuer = f"{ISSUER}/messages_{tag.split('-')[0]}.properties"
                formatter = f"{MODULES}/format.ts"
                parent = f"{LOGIN}/theme.properties"
                self.assertEqual(set(files), {f"{MODULES}/{name}.ts" for name in messages} | {formatter, issuer, parent})
                for name, text in files.items():
                    if not data or name in (formatter, parent):
                        self.assertEqual(text.encode(), public[name])
                    else:
                        self.assertIn(self.marker, text)
                self.cli("--verify-review", tag, key, data=data)
        self.assertEqual(set(self.bundles.iterdir()), expected)
        self.assertEqual(public_files(), public)

    def test_private_input_spanning_multiple_pipe_buffers(self):
        # Split multibyte text across reads and bind the review to every byte.
        self.candidate["messages"]["identity"]["invalidCredentials"] += " उदाहरण" * 8192
        data = canonical(self.candidate)
        self.assertGreater(len(data), 128 * 1024)
        key = self.cli("--review", "hi-IN", data=data)
        self.cli("--verify-review", "hi-IN", key, data=data)
        self.cli("--verify-review", "hi-IN", key, data=data[:-2], fails=True)

    def test_no_overwrite_or_repair_and_recheck_candidate_and_formatter(self):
        data = canonical(self.candidate)
        self.cli("--verify-review", "hi-IN", "0" * 64, data=data, fails=True)
        self.assertFalse(self.bundles.exists())
        key = self.cli("--review", "hi-IN", data=data)
        path = self.bundles / f"hi-IN-{key}.json"
        original = path.stat()
        self.assertEqual(self.cli("--review", "hi-IN", data=data), key)
        self.assertEqual(path.stat().st_mtime_ns, original.st_mtime_ns)
        verify = ("--verify-review", "hi-IN", key)
        self.cli(*verify, data=data.replace(b"private-marker", b"changed", 1), fails=True)
        formatter = self.root / MODULES / "format.ts"
        before = formatter.read_bytes()
        formatter.write_bytes(before + b"// changed\n")
        self.cli(*verify, data=data, fails=True)
        formatter.write_bytes(before + b"// invalid byte \xff\n")
        self.cli("--review", "hi-IN", data=data, fails=True)
        self.assertEqual(list(self.bundles.iterdir()), [path])
        formatter.write_bytes(before)
        self.cli(*verify, data=data)
        # Same length and parsed JSON. A byte comparison must still reject the edited indentation.
        altered = path.read_bytes().replace(b"\n  ", b"\n \t", 1)
        path.write_bytes(altered)
        self.cli(*verify, data=data, fails=True)
        self.cli("--review", "hi-IN", data=data, fails=True)
        self.assertEqual(path.read_bytes(), altered)
        path.unlink()
        self.bundles.rmdir()
        self.cli(*verify, data=data, fails=True)
        self.assertFalse(self.bundles.exists())

    def test_reject_invalid_input_without_echo_or_publication(self):
        data = canonical(self.candidate)
        for invalid in [b"", b'{"private-marker":', data.rstrip(), data.replace(b"\n", b"\r\n"),
                        data.replace(b"private-marker", b"\xff", 1),
                        canonical({**self.candidate, "source": "0" * 64}),
                        canonical({**self.candidate, "locale": "bn-IN"}),
                        canonical({**self.candidate, "messages": self.english}),
                        data.replace(b"private-marker", "⟦private-marker⟧".encode(), 1)]:
            self.cli("--review", "hi-IN", data=invalid, fails=True)
        for tag in ["hi_IN", "qps-ploc", "../private-marker"]:
            self.cli("--review", tag, data=canonical({**self.candidate, "locale": tag}), fails=True)
        self.cli("--verify-review", "hi-IN", "../private-marker", data=data, fails=True)
        self.assertEqual(list(self.root.rglob("*.json")), [self.root / SOURCE])

    def test_refuse_redirected_output_and_ignore_private_tree_in_public_checks(self):
        redirected = self.root / self.marker
        redirected.mkdir(mode=0o700)
        reports = self.root / "reports"
        reports.symlink_to(redirected, target_is_directory=True)
        self.cli("--review", "en-IN", fails=True)
        self.cli("--check")
        self.assertFalse(list(redirected.iterdir()))
        reports.unlink()
        key = self.cli("--review", "en-IN")
        path = self.bundles / f"en-IN-{key}.json"
        for entry in (path, self.bundles):
            mode = entry.stat().st_mode & 0o777
            entry.chmod(mode | 0o040)
            self.cli("--verify-review", "en-IN", key, fails=True)
            entry.chmod(mode)
        target = path.rename(redirected / "copy.json")
        path.symlink_to(target)
        self.cli("--review", "en-IN", fails=True)
        self.cli("--verify-review", "en-IN", key, fails=True)
        self.assertTrue(path.is_symlink())
        self.assertEqual(sha256(target.read_bytes()).hexdigest(), key)
