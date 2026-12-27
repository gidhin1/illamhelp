"""Regression coverage for CI selection, artifact privacy and security gates."""
import hashlib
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


def mock_search_build(root):
    docker = root / "docker"
    docker.write_text("""#!/bin/bash
set -eu
[[ "$*" == "build --platform linux/amd64 --tag illamhelp/opensearch:local-"*"-scan -" ]] || exit 2
grep -q '^FROM opensearchproject/opensearch:' || exit 3
[[ "${FAIL-}" != build ]]
""")
    docker.chmod(0o700)


def fixture_repository(root):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}

    def git(*args):
        return subprocess.check_output(
            ["git", "-c", "user.name=Fixture", "-c", "user.email=ci@example.invalid",
             "-c", "core.autocrlf=false", "-c", "commit.gpgSign=false", *args],
            cwd=root, env=env, text=True
        ).strip()

    git("init", "-q")
    return git, env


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

    def test_client_pull_requests_keep_redis_and_avoid_unrelated_server_builds(self):
        for paths, expected in [
            (["web/src/app/page.tsx"], ["web"]),
            (["README.md", "mobile/App.tsx"], []),
            (["packages/shared-types/src/messages/alerts.ts", "admin/src/app/page.tsx"], ["web", "admin"]),
            (["packages/shared-types/messages/en-IN.json", "scripts/language_messages.mjs"], ["web", "admin"]),
            (["packages/shared-types/src/messages/deletion.ts", "mobile/tests/deletion-messages.test.mjs",
              "tests/qa/test_catalogue.py", "docs/qa/traceability.csv"], ["web", "admin"]),
            (["mobile/tests/card-growth.test.mjs", "tests/qa/test_catalogue.py"], []),
        ]:
            plan = scope.plan_for("pull_request", paths)
            self.assertEqual([i["name"] for i in json.loads(plan["images"])], expected)
            self.assertEqual((plan["docs"], plan["backend"], plan["api"]), ("false", "false", "false"))
            self.assertEqual(scope.plan_for("push", paths)["backend"], "true")
        for path in ["web/package.json", "pnpm-lock.yaml", "api-java/pom.xml", "proto/events.proto",
                     "tests/postgres/fixtures/people-search-response.json", "packages/shared-types/package.json",
                     ".github/workflows/ci.yml", "scripts/ci_scope.py", "scripts/qa_catalogue.py",
                     "mobile/tests/package.json", "infra/db/schema.sql", "unknown"]:
            plan = scope.plan_for("pull_request", ["web/src/app/page.tsx", path])
            self.assertEqual((plan["backend"], plan["api"]), ("true", "true"), path)
        self.assertEqual(scope.plan_for("pull_request", [])["backend"], "true")
        self.assertNotIn("mvn clean compile", CI)
        self.assertNotIn("needs.build", CI)
        self.assertIn("bash scripts/with-workspace-fixtures.sh --clients pnpm -r test", CI)
        self.assertIn("bash scripts/with-workspace-fixtures.sh pnpm test", CI)
        self.assertIn("client-images:\n    needs: scope", CI)
        self.assertIn("needs.client-images.result", CI)
        record = CI.split("Record shared QA journeys", 1)[1].split("run:", 1)[0]
        self.assertIn("steps.private-export.outcome == 'success'", record)
        self.assertEqual(scope.image_spec("api-speech")["target"], "speech")

    def test_committed_rename_and_missing_metadata(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            git, env = fixture_repository(root)

            def plan(event, payload):
                source, output = root / "event", root / "output"
                source.write_text(json.dumps(payload))
                output.write_text("")
                subprocess.run(["python3", "-B", scope.__file__], check=True, cwd=root, capture_output=True,
                               env=dict(env, GITHUB_EVENT_NAME=event, GITHUB_EVENT_PATH=str(source),
                                        GITHUB_OUTPUT=str(output)))
                entries = (line.split("=", 1) for line in output.read_text().splitlines())
                return {key: json.loads(value) for key, value in entries}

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
            self.assertTrue(plan("push", {"before": base})["backend"])
            self.assertEqual(pr["images"], plan("push", {"before": base})["images"])
            for event, payload in [("workflow_dispatch", {}), ("pull_request", {}),
                                   ("push", {"before": base, "forced": True}),
                                   ("push", {"before": "b" * 40})]:
                result = plan(event, payload)
                self.assertTrue(result["api"])
                self.assertEqual(len(result["images"]), 5)

    def test_triggers_and_private_image_permissions(self):  # TC-QAQ-004-A
        triggers = CI.split("permissions:", 1)[0]
        self.assertIn("push:\n    branches: [main]", triggers)
        self.assertIn("pull_request:\n", triggers)
        self.assertIn("workflow_dispatch:", triggers)
        self.assertNotIn("pull_request_target", triggers)
        self.assertNotIn("schedule:", triggers)
        self.assertIn("cancel-in-progress: ${{ github.event_name == 'pull_request' }}", triggers)
        self.assertIn("github.event.pull_request.head.repo.full_name == github.repository", CI)
        selection = CI.split("  scope:", 1)[1].split("runs-on:", 1)[0]
        for flag, visibility in [("true", "private"), ("false", "public")]:
            self.assertIn(f"github.event.repository.private == {flag} && "
                          f"github.event.repository.visibility == '{visibility}'", selection)
        self.assertIn("github.event.repository.fork == false", selection)
        self.assertNotIn("packages: write", CI.split("  release:")[0])
        self.assertEqual(CI.count("packages: write"), 1)
        for source in [CI.split("  release:")[1], IMAGES.split("Publish image to GHCR")[1]]:
            self.assertIn("github.event_name == 'workflow_dispatch' && inputs.publish", source)
            self.assertIn("github.ref == 'refs/heads/main'", source)
            self.assertIn("github.event.repository.private == true", source.split("permissions:", 1)[0])
            self.assertIn("github.event.repository.visibility == 'private'", source.split("permissions:", 1)[0])
        self.assertLess(IMAGES.index('.visibility == "private"'), IMAGES.index("docker login"))
        self.assertIn('test "${digest%% *}" = "$API_JAR_SHA256"', IMAGES)
        self.assertIn("timeout --kill-after=1s 15s", IMAGES)

    def test_public_runs_do_not_export_qa_or_packages(self):
        steps = CI.split("      - name: ")
        uploads = [s for s in steps if "uses: actions/upload-artifact@" in s]
        self.assertEqual(len(uploads), 2)
        for step in uploads + [next(s for s in steps if "scripts/qa.py ci" in s)]:
            self.assertIn("steps.private-export.outcome == 'success'", step)
        check = next(s for s in steps if "id: private-export" in s)
        self.assertIn("github.event.repository.private == true", check)
        self.assertIn("github.event.repository.visibility == 'private'", check)
        self.assertNotIn("upload-artifact@", IMAGES)
        download = IMAGES.split("Download the tested API package")[1].split("uses:")[0]
        self.assertIn("github.event.repository.visibility == 'private'", download)

        # Even an old private event must not upload to a now-public repository.
        shell = textwrap.dedent(check.split("run: |", 1)[1])
        private = dict(full_name="gidhin1/illamhelp", private=True, visibility="private", fork=False)
        with tempfile.TemporaryDirectory() as folder:
            gh = Path(folder) / "gh"
            gh.write_text('#!/bin/bash\n[[ "$*" == "api repos/gidhin1/illamhelp" ]] || exit 1\n'
                          'echo "$METADATA"\n')
            gh.chmod(0o700)
            for patch in [dict(private=False, visibility="public"), dict(visibility="public"),
                          dict(full_name="other/illamhelp"), dict(fork=True), None, {}]:
                env = dict(PATH=f"{folder}:/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin",
                           RUNNER_ENVIRONMENT="github-hosted", ACT="true",
                           METADATA="" if patch is None else json.dumps({**private, **patch}))
                result = subprocess.run(["bash", "-ec", shell], env=env, capture_output=True)
                self.assertEqual(result.returncode == 0, patch == {}, patch)

    def test_image_jobs_check_the_tested_digest_before_and_after_docker(self):
        rebuild = IMAGES.split("Rebuild the public API package")[1].split("      - name:", 1)[0]
        self.assertIn("github.event.repository.visibility == 'public'", rebuild)
        self.assertIn("api-java/pom.xml -DskipTests package", rebuild)
        shell = textwrap.dedent(IMAGES.split("      - name: Build image", 1)[1]
                                .split("run: |", 1)[1].split("      - name:", 1)[0])
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "verified-api").mkdir()
            (root / "verified-api/api.jar").write_bytes(b"tested")
            digest = hashlib.sha256(b"tested").hexdigest()
            docker = root / "docker"
            docker.write_text('#!/bin/bash\necho "$1" >> "$RUNNER_TEMP/calls"\n'
                              'if [[ "$1" == run ]]; then echo "$IMAGE_SHA  /app/api.jar"; fi\n')
            docker.chmod(0o700)
            calls = root / "calls"
            for expected, actual, ok in [("", digest, False), ("0" * 64, digest, False),
                                         (digest, "0" * 64, False), (digest, digest, True)]:
                calls.write_text("")
                env = dict(PATH=f"{folder}:/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin:/sbin",
                           RUNNER_TEMP=folder, DOCKERFILE="infra/docker/api.Dockerfile", BUILD_TARGET="",
                           APP_IMAGE="fixture", API_JAR_SHA256=expected, IMAGE_SHA=actual,
                           GITHUB_SHA="a" * 40, GITHUB_REPOSITORY="gidhin1/illamhelp")
                result = subprocess.run(["bash", "-ec", shell], env=env, capture_output=True)
                self.assertEqual(result.returncode == 0, ok, result.stderr)
                self.assertEqual(calls.read_text().splitlines(), ["build", "run"] if expected == digest else [])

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
            env = dict(IMAGES=planned, API=str(planned != "[]").lower(), CLIENT_RESULT="skipped",
                       IMAGE_RESULT=outcome, RELEASE_RESULT=release,
                       PUBLISH=publish, CHECKS=checks)
            proc = subprocess.run(["bash", "-ec", shell], env=env)
            self.assertEqual(proc.returncode == 0, ok, env)
        for client in ("success", "skipped", "failure", "cancelled", ""):
            env = dict(IMAGES="[1]", API="false", CLIENT_RESULT=client, IMAGE_RESULT="skipped",
                       RELEASE_RESULT="skipped", PUBLISH="false", CHECKS="true")
            proc = subprocess.run(["bash", "-ec", shell], env=env)
            self.assertEqual(proc.returncode == 0, client == "success", env)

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
                           VERIFIED_IMAGE="sha256:" + "b" * 64,
                           METADATA="" if patch is None else json.dumps({**package, **patch}))
                result = subprocess.run(["bash", "-ec", shell], env=env, capture_output=True)
                if patch == {}:
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual(log.read_text().splitlines(), ["login", "tag", "push", "logout"])
                else:
                    self.assertNotEqual(result.returncode, 0)
                    self.assertFalse(log.exists())

    def test_all_pinned_scans_run_and_any_failure_blocks(self):  # TC-QAQ-003-A
        compose = "infra/docker-compose.yml"
        app = "charts/illamhelp-app/values.yaml"
        infra = "charts/illamhelp-local-infra/values.yaml"
        references = {}
        for path in (compose, app, infra):
            # The application chart splits Envoy's repository and pinned tag.
            source = re.sub(r"repository:\s+(\S+)\s+tag:\s+(\S+)", r"image: \1:\2", (ROOT / path).read_text())
            references[path] = re.findall(r"[\w-]+:\s+(?:&\S+\s+)?(\S+@sha256:[a-f0-9]{64})", source)
        expected = set().union(*references.values())
        recipe = (ROOT / "infra/docker/opensearch.Dockerfile").read_bytes()
        search = "illamhelp/opensearch:local-" + hashlib.sha256(recipe).hexdigest()[:16]
        self.assertRegex(recipe, rb"FROM opensearchproject/opensearch:[\d.]+@sha256:[a-f0-9]{64}\n")
        self.assertRegex(recipe, rb"ADD --checksum=sha256:[a-f0-9]{64} ")
        for path in (compose, infra):
            self.assertIn(search + "\n", (ROOT / path).read_text())
        expected.add(search + "-scan")

        def pin(path, repository):
            matches = [ref for ref in references[path] if ref.split("@")[0].split(":")[0] == repository]
            self.assertEqual(len(matches), 1, f"Expected one pinned {repository} image in {path}")
            return matches[0]

        pin(app, "curlimages/curl")
        for repository in ("redis", "clamav/clamav-debian"):
            self.assertEqual(pin(compose, repository), pin(infra, repository))
        for path, key in (("tests/overload/rehearse.py", "REDIS"), ("tests/redis/ranked_window_memory.py", "IMAGE")):
            fixture = (ROOT / path).read_text()
            self.assertEqual(re.findall(rf'^{key} = "([^"]+)"$', fixture, re.M), [pin(compose, "redis")], path)
        self.assertTrue(any(name.startswith("axllent/mailpit:") for name in expected))
        policy = Path("infra/trivy-image-exceptions.txt")
        approved = "postgres:18-alpine@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71"
        entries = (ROOT / policy).read_text().splitlines()
        if any(row.strip() and not row.lstrip().startswith("#") for row in entries):
            self.assertIn(f"# Image: {approved}", entries)
            self.assertIn(approved, expected)
        with tempfile.TemporaryDirectory() as folder:
            mock_search_build(Path(folder))
            scanner = Path(folder) / "trivy"
            scanner.write_text(
                '#!/bin/bash\necho "$*" >> "$LOG"\necho raw-report\necho raw-diagnostic >&2\n'
                'if [[ "$*" == *"postgres:"* && "$FAIL" == "vuln" ]]; then exit 42; fi\n'
                'if [[ "$*" == *"mailpit:"* && "$FAIL" == "error" ]]; then exit 1; fi\n'
                'if [[ "$*" == *"illamhelp/opensearch:"* && "$FAIL" == "search" ]]; then exit 42; fi\n'
            )
            scanner.chmod(0o700)
            log = Path(folder) / "log"
            for mode, fail in [(None, "vuln"), ("false", "error"), ("false", "none"),
                               ("false", "build"), ("false", "search"), ("true", "search"),
                               ("true", "vuln"), ("true", "error"), ("true", "none")]:
                log.write_text("")
                env = dict(PATH=f"{folder}:{os.environ['PATH']}", LOG=str(log), FAIL=fail)
                if mode is not None:
                    env["SCAN_PUBLISH"] = mode
                proc = subprocess.run(["bash", "scripts/scan-infra-images.sh"], cwd=ROOT,
                                      capture_output=True, env=env, text=True)
                self.assertEqual(proc.returncode, int(fail != "none"), proc.stderr)
                self.assertNotIn("raw-", proc.stdout + proc.stderr)
                if fail == "vuln":
                    self.assertIn("vulnerability findings", proc.stderr)
                elif fail == "error":
                    self.assertIn("scan failed", proc.stderr)
                commands = log.read_text().splitlines()
                scanned = expected - {search + "-scan"} if fail == "build" else expected
                self.assertEqual(len(commands), len(scanned))
                self.assertEqual({cmd.split()[-1] for cmd in commands}, scanned)
                for cmd in commands:
                    if cmd.endswith(search + "-scan"):
                        self.assertIn("--image-src docker", cmd)
                    published = mode == "true"
                    filters = ("--ignore-unfixed=false --severity HIGH,CRITICAL"
                               if published else "--ignore-unfixed --severity CRITICAL")
                    self.assertIn(filters + " --exit-code 42", cmd)
                    waived = not published and "CVE-2025-68121" in entries and cmd.split()[-1] == approved
                    self.assertIn(f"--ignorefile {policy if waived else '/dev/null'} ", cmd)

    def test_routine_waiver_cannot_transfer_to_a_new_image_or_a_second_cve(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            mock_search_build(root)
            policy = root / "infra/trivy-image-exceptions.txt"
            policy.parent.mkdir()
            scanner = root / "trivy"
            scanner.write_text('#!/bin/bash\necho "$*" >> calls\n')
            scanner.chmod(0o700)
            env = dict(PATH=f"{root}:{os.environ['PATH']}")
            command = ["bash", ROOT / "scripts/scan-infra-images.sh"]
            policy.write_text("# Image: postgres:18-alpine@sha256:" + "a" * 64 + "\nCVE-2025-68121\n")
            subprocess.run(command, cwd=root, env=env, check=True, capture_output=True)
            for cmd in (root / "calls").read_text().splitlines():
                self.assertIn("--ignorefile /dev/null ", cmd)
            for mode in ("", "yes", "TRUE"):
                self.assertNotEqual(subprocess.run(command, cwd=root, env=dict(env, SCAN_PUBLISH=mode),
                                                   capture_output=True).returncode, 0)
            policy.write_text(policy.read_text() + "CVE-2025-0001\n")
            self.assertNotEqual(subprocess.run(command, cwd=root, env=env, capture_output=True).returncode, 0)

    def test_only_publication_requires_zero_infrastructure_exceptions(self):  # TC-QAQ-004-A
        job = CI.split("\n  trivy-images:", 1)[1].split("\n  semgrep:", 1)[0]
        step = "run: python3 -B scripts/check_release_exceptions.py"
        self.assertIn("SCAN_PUBLISH: ${{ github.event_name == 'workflow_dispatch' && inputs.publish }}", job)
        self.assertIn("ignore-unfixed: ${{ github.event_name != 'workflow_dispatch' || !inputs.publish }}", CI)
        self.assertIn("if: github.event_name == 'workflow_dispatch' && inputs.publish\n        " + step, job)
        self.assertLess(job.index("run: bash scripts/scan-infra-images.sh"), job.index(step))
        self.assertIn("trivy-images", CI.split("\n  release:", 1)[1].split("if:", 1)[0])
        self.assertIn("needs.trivy-images.result == 'success'", CI.split("\n  required:", 1)[1])

    def test_publication_rejects_exceptions_and_tampered_policy(self):  # TC-STD-007-A
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            policy = root / "infra/trivy-image-exceptions.txt"
            policy.parent.mkdir()
            git, env = fixture_repository(root)

            def check(allowed=False):
                result = subprocess.run(["python3", "-B", ROOT / "scripts/check_release_exceptions.py"],
                                        cwd=root, env=env, capture_output=True)
                self.assertEqual(result.returncode == 0, allowed, result.stderr)

            clean = b"  # No exceptions\r\n\t\n"
            for data in (b"", clean, b"CVE-2025-68121", b"  CVE-2025-14813 exp:2000-01-01\n",
                         b"# note\nunknown", b"# note\rCVE-2025-68121", b"# bad\x00", b"\xff"):
                with self.subTest(data=data):
                    policy.write_bytes(data)
                    git("add", "infra")
                    git("commit", "-qm", "policy")
                    env["GITHUB_SHA"] = git("rev-parse", "HEAD")
                    check(data in (b"", clean))
            # Do not allow replacing the rejected file with an empty policy.
            git("update-index", "--assume-unchanged", str(policy))
            policy.write_bytes(clean)
            check()
            git("update-index", "--no-assume-unchanged", str(policy))
            git("add", "infra")
            git("commit", "-qm", "cleared")
            check()  # Wrong revision.
            env["GITHUB_SHA"] = git("rev-parse", "HEAD")
            check(True)
            policy.chmod(0)
            check()
            policy.unlink()
            check()
            (root / "alternate").write_bytes(clean)
            policy.symlink_to(root / "alternate")
            check()
