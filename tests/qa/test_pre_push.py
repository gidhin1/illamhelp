"""Exercise the installed hook with Git's pre-push protocol, entirely offline."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
ZERO = "0" * 40


class PrePushTest(unittest.TestCase):
    def run_command(self, *args, data="", success=True, **env):
        result = subprocess.run(args, cwd=self.repo, env={**self.env, **env},
                                input=data, capture_output=True, text=True)
        self.assertEqual(result.returncode == 0, success, result.stdout + result.stderr)
        return result.stdout.strip()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Path(tmp.name)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        self.env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
                        PATH=f"{self.repo}/.git:{self.env['PATH']}", ILLAMHELP_DOCS_ONLY="1")
        self.run_command("git", "init", "-q", "-b", "main")
        self.run_command("git", "config", "user.name", "Local QA")
        self.run_command("git", "config", "user.email", "qa@example.invalid")
        for name in ("install-pre-push.sh", "git-hooks/pre-push", "pre_push.py", "ci_scope.py"):
            target = self.repo / "scripts" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / "scripts" / name, target)
        (self.repo / "scripts/validate-push.sh").write_text(
            'echo "$ILLAMHELP_DOCS_ONLY" >> .git/runs\n'
            'if [ "$EDIT" = yes ]; then touch changed; fi\nexit "${TEST_RESULT:-0}"\n')
        scanner = self.repo / ".git/gitleaks"
        scanner.write_text('#!/bin/sh\necho "$*" >> .git/scans\nexit "${SCAN_RESULT:-0}"\n')
        scanner.chmod(0o700)
        self.hook = self.repo / ".git/hooks/pre-push"
        self.install = ["bash", "scripts/install-pre-push.sh"]
        self.run_command(*self.install)
        self.base = self.commit("app.py")
        self.run_command("git", "update-ref", "refs/remotes/origin/main", self.base)

    def commit(self, path):
        file = self.repo / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text("sample\n")
        self.run_command("git", "add", "--all")
        self.run_command("git", "commit", "-qm", "synthetic change")
        return self.run_command("git", "rev-parse", "HEAD")

    def invoke(self, updates, **kwargs):
        self.run_command(self.hook, "origin", data=updates, **kwargs)

    def test_install_is_idempotent_and_preserves_custom_hooks(self):
        self.run_command(*self.install)
        self.hook.write_text("custom hook")
        self.run_command(*self.install, success=False)
        self.assertEqual(self.hook.read_text(), "custom hook")
        self.run_command("git", "config", "core.hooksPath", "custom")
        self.run_command(*self.install, success=False)
        self.assertFalse((self.repo / "custom").exists())

    def test_switch_to_branch_without_scripts_fails_closed(self):
        (self.repo / "scripts/pre_push.py").unlink()
        self.invoke(f"HEAD {self.base} refs/heads/topic {ZERO}\n", success=False)
        self.assertFalse((self.repo / ".git/runs").exists())

    def test_new_branch_uses_origin_main_and_renames_do_not_hide_code(self):
        tip = self.commit("docs/guide.md")
        self.invoke(f"HEAD {tip} refs/heads/topic {ZERO}\n")
        self.assertIn(f"{self.base}..{tip}", (self.repo / ".git/scans").read_text())
        (self.repo / "app.py").rename(self.repo / "docs/app.md")
        renamed = self.commit("docs/app.md")
        self.invoke(f"HEAD {renamed} refs/heads/topic {tip}\n")
        self.assertEqual((self.repo / ".git/runs").read_text(), "1\n0\n")

    def test_unknown_base_scans_all_history_and_requires_full_checks(self):
        tip = self.commit("docs/guide.md")
        self.invoke(f"HEAD {tip} refs/heads/topic {'b' * 40}\n")
        scan = (self.repo / ".git/scans").read_text()
        self.assertIn("--redact", scan)
        self.assertIn(tip, scan)
        self.assertNotIn("..", scan)
        self.assertEqual((self.repo / ".git/runs").read_text(), "0\n")

    def test_detached_force_update_and_annotated_tag_validate_once(self):
        other = self.commit("docs/other.md")
        self.run_command("git", "checkout", "-q", "--detach", self.base)
        tip = self.commit("docs/guide.md")
        self.run_command("git", "tag", "-am", "local tag", "sample")
        self.run_command("git", "tag", "-am", "outer tag", "outer", "sample")
        tag = self.run_command("git", "rev-parse", "refs/tags/outer")
        self.invoke(f"refs/tags/outer {tag} refs/tags/outer {ZERO}\nHEAD {tip} refs/heads/topic {other}\n")
        scans = (self.repo / ".git/scans").read_text()
        self.assertEqual(scans.count("stdin --redact"), 2)
        self.assertIn(f"{other}..{tip}", scans)
        self.assertIn(f"{self.base}..{tip}", scans)
        self.assertEqual((self.repo / ".git/runs").read_text(), "0\n")

    def test_deletions_need_no_checks_but_unverified_tips_block_the_push(self):
        self.invoke(f"(delete) {ZERO} refs/heads/old {self.base}\n")
        tip = self.commit("app2.py")
        self.invoke(f"HEAD {tip} refs/heads/topic {ZERO}\nother {self.base} refs/heads/other {ZERO}\n",
                    success=False)
        self.invoke(f"HEAD invalid refs/heads/topic {ZERO}\n", success=False)
        self.assertFalse((self.repo / ".git/runs").exists())

    def test_dirty_tree_scanner_failure_and_failed_or_stale_validation_block(self):
        update = f"HEAD {self.commit('app2.py')} refs/heads/topic {self.base}\n"
        self.invoke(update, SCAN_RESULT="1", success=False)
        self.assertFalse((self.repo / ".git/runs").exists())
        self.invoke(update, TEST_RESULT="1", success=False)
        self.invoke(update, EDIT="yes", success=False)
        self.invoke(update, success=False)  # untracked
        self.run_command("git", "add", "changed")
        self.invoke(update, success=False)  # staged
        self.assertEqual((self.repo / ".git/runs").read_text(), "0\n0\n")
