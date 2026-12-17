"""Regression coverage for private CI, its path selection and security gates."""
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import textwrap
import unittest


ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("ci_scope", ROOT / "scripts/ci_scope.py")
scope = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scope)
CI = (ROOT / ".github/workflows/ci.yml").read_text()
IMAGES = (ROOT / ".github/workflows/images.yml").read_text()


class ScopeTest(unittest.TestCase):
    def test_qualification_inputs_and_unknowns_require_full_checks(self):  # TC-QAQ-002-A
        for path in ("docs/qa/interface-shapes.md", "docs/evidence/fixture.json.gz",
                     "pnpm-lock.yaml", "mobile/package.json", "packages/shared-types/index.ts", "scripts/run.py",
                     ".github/workflows/ci.yml", "tests/postgres/fixtures/people-search-response.json",
                     "infra/docker/api.Dockerfile", "unknown"):
            with self.subTest(path=path):
                self.assertFalse(scope.docs_only(["README.md", path]))
                self.assertEqual(scope.images_for([path]), scope.IMAGES)
        self.assertFalse(scope.docs_only([]))
        self.assertEqual(scope.images_for([]), scope.IMAGES)
        self.assertTrue(scope.docs_only(["README.md", "docs/brd/contracts.md", "docs/qa/traceability.csv"]))

    def test_image_matrix_includes_all_affected_consumers(self):
        self.assertEqual(scope.images_for(["web/source", "admin/source", "docs/x.md"]), ("web", "admin"))
        self.assertEqual(scope.images_for(["mobile/source"]), ())
        self.assertFalse(scope.docs_only(["mobile/source"]))
        for source in ["api-java/original", "proto/internal/foo", "infra/db/migrations/schema.sql"]:
            self.assertEqual(scope.images_for([source]), ("api", "api-speech", "api-visual"))
        self.assertEqual(scope.images_for(["api-java/original", "web/source"]), (*scope.API, "web"))
        for name in scope.IMAGES:
            self.assertTrue((ROOT / scope.image_spec(name)["dockerfile"]).is_file())
        self.assertEqual(scope.image_spec("api-visual")["target"], "visual")
        self.assertEqual(scope.image_spec("api-speech")["target"], "speech")

    def test_committed_rename_and_missing_metadata(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}

            def git(*args):
                return subprocess.check_output(
                    ["git", "-c", "user.name=Fixture", "-c", "user.email=ci@example.invalid", *args],
                    cwd=root, env=env, text=True
                ).strip()

            def plan(event, payload):
                source, output = root / "event", root / "output"
                source.write_text(json.dumps(payload))
                output.write_text("")
                subprocess.run(["python3", "-B", scope.__file__], check=True, cwd=root, capture_output=True,
                               env=dict(env, GITHUB_EVENT_NAME=event, GITHUB_EVENT_PATH=str(source),
                                        GITHUB_OUTPUT=str(output)))
                entries = (line.split("=", 1) for line in output.read_text().splitlines())
                return {key: json.loads(value) for key, value in entries}

            git("init", "-q")
            (root / "web").mkdir()
            (root / "web/file.ts").write_text("export {}")
            git("add", "web")
            git("commit", "-qm", "start")
            base = git("rev-parse", "HEAD")
            git("mv", "web/file.ts", "README.md")
            git("commit", "-qm", "rename")
            pr = plan("pull_request", {"pull_request": {"base": {"sha": base}}})
            self.assertFalse(pr["docs"])
            self.assertEqual(pr["images"], [scope.image_spec("web")])
            self.assertEqual(pr, plan("push", {"before": base}))
            for event, payload in [("workflow_dispatch", {}), ("pull_request", {}),
                                   ("push", {"before": base, "forced": True}),
                                   ("push", {"before": "b" * 40})]:
                result = plan(event, payload)
                self.assertTrue(result["api"])
                self.assertEqual(len(result["images"]), 5)

    def test_private_triggers_and_image_permissions(self):  # TC-QAQ-004-A
        triggers = CI.split("permissions:", 1)[0]
        self.assertIn("push:\n    branches: [main]", triggers)
        self.assertIn("pull_request:\n", triggers)
        self.assertIn("workflow_dispatch:", triggers)
        self.assertNotIn("pull_request_target", triggers)
        self.assertNotIn("schedule:", triggers)
        self.assertIn("cancel-in-progress: ${{ github.event_name == 'pull_request' }}", triggers)
        self.assertIn("github.event.pull_request.head.repo.full_name == github.repository", CI)
        self.assertIn("github.event.repository.private == true", CI)
        self.assertNotIn("packages: write", CI.split("  release:")[0])
        self.assertEqual(CI.count("packages: write"), 1)
        for source in [CI.split("  release:")[1], IMAGES.split("Publish image to GHCR")[1]]:
            self.assertIn("github.event_name == 'workflow_dispatch' && inputs.publish", source)
            self.assertIn("github.ref == 'refs/heads/main'", source)
        self.assertLess(IMAGES.index('.visibility == "private"'), IMAGES.index("docker login"))
        self.assertIn('test "${digest%% *}" = "$API_JAR_SHA256"', IMAGES)
        self.assertIn("timeout --kill-after=1s 15s", IMAGES)

    def test_required_check_never_accepts_failed_or_missing_work(self):
        shell = textwrap.dedent(CI.split("      - name: Require every planned job", 1)[1].split("run: |", 1)[1])
        for planned, outcome, publish, release, checks, ok in [
            ("[]", "skipped", "false", "skipped", "true", True),
            ("[1]", "success", "false", "skipped", "true", True),
            ("[1]", "skipped", "false", "skipped", "true", False),
            ("[1]", "failure", "false", "skipped", "true", False),
            ("[1]", "success", "false", "skipped", "false", False),
            ("[1]", "skipped", "true", "failure", "true", False),
            ("[1]", "skipped", "true", "success", "true", True),
        ]:
            env = dict(IMAGES=planned, IMAGE_RESULT=outcome, RELEASE_RESULT=release,
                       PUBLISH=publish, CHECKS=checks)
            proc = subprocess.run(["bash", "-ec", shell], env=env)
            self.assertEqual(proc.returncode == 0, ok, env)

    def test_registry_lookup_fails_closed_before_login(self):
        shell = textwrap.dedent(IMAGES.split("Publish image to GHCR", 1)[1].split("run: |", 1)[1])
        package = {"name": "illamhelp/api", "owner": {"login": "gidhin1"}, "visibility": "private",
                   "repository": {"full_name": "gidhin1/illamhelp", "private": True}}
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            # Only fixture commands are on PATH for the two external services.
            (root / "gh").write_text(
                '#!/bin/bash\n[[ "$*" == "api /user/packages/container/illamhelp%2Fapi" ]] || exit 1\n'
                '[[ -n "$METADATA" ]] || exit 1\necho "$METADATA"\n')
            (root / "docker").write_text('#!/bin/bash\necho "$1" >> "$RUNNER_TEMP/commands"\n')
            for name in ["gh", "docker"]:
                (root / name).chmod(0o700)
            log = root / "commands"
            for patch in (None, {"visibility": "public"}, {"repository": {}},
                          {"owner": {"login": "other"}}, {"name": "different"}, {}):
                env = dict(PATH=f"{root}:/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin",
                           RUNNER_TEMP=folder, APP_NAME="api", GITHUB_ACTOR="test",
                           GITHUB_REPOSITORY="gidhin1/illamhelp", GITHUB_SHA="a" * 40,
                           METADATA="" if patch is None else json.dumps({**package, **patch}))
                result = subprocess.run(["bash", "-ec", shell], env=env, capture_output=True)
                if patch == {}:
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual(log.read_text().splitlines(), ["login", "tag", "push", "logout"])
                else:
                    self.assertNotEqual(result.returncode, 0)
                    self.assertFalse(log.exists())

    def test_all_pinned_scans_run_and_any_failure_blocks(self):  # TC-QAQ-003-A
        expected = set()
        for path in ("infra/docker-compose.yml", "charts/illamhelp-app/values.yaml"):
            expected.update(re.findall(r"image:\s+(?:&\S+\s+)?(\S+@sha256:[a-f0-9]{64})", (ROOT / path).read_text()))
        with tempfile.TemporaryDirectory() as folder:
            scanner = Path(folder) / "trivy"
            scanner.write_text('#!/bin/bash\necho "$*" >> "$LOG"\n[[ "$*" != *"$FAIL"* ]]\n')
            scanner.chmod(0o700)
            log = Path(folder) / "log"
            for fail in ("postgres:", "nothing"):
                log.write_text("")
                env = dict(PATH=f"{folder}:{os.environ['PATH']}", LOG=str(log), FAIL=fail)
                proc = subprocess.run(["bash", "scripts/scan-infra-images.sh"], cwd=ROOT,
                                      capture_output=True, env=env)
                self.assertEqual(proc.returncode, int(fail == "postgres:"))
                commands = log.read_text().splitlines()
                self.assertEqual(len(commands), 10)
                self.assertEqual({cmd.split()[-1] for cmd in commands}, expected)
                for cmd in commands:
                    self.assertIn("--severity CRITICAL --exit-code 1", cmd)
                    self.assertIn("--ignorefile infra/trivy-image-exceptions.txt", cmd)
