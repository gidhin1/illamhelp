"""Exercise local push and hosted fixture orchestration without external services."""
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[2]


class PushSuiteTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for name in ("scripts", "infra", "bin", "tmp"):
            (self.root / name).mkdir()
        for name in ("scripts/validate-push.sh", "scripts/with-workspace-fixtures.sh", "infra/docker-compose.yml"):
            shutil.copyfile(ROOT / name, self.root / name)
        for fixture in ("with-media-storage-fixture", "with-outbox-fixtures"):
            (self.root / f"scripts/{fixture}.sh").write_text('exec "$@"\n')
        self.log = self.root / "checks"
        tool = self.root / "bin/tools"
        tool.write_text(r"""#!/usr/bin/env bash
set -eu
tool=${0##*/}
echo "$tool $*" >> "$HOME/checks"
if [[ -n "${P12_RUNTIME_IDENTITIES-}" || -n "${GH_TOKEN-}" ]]; then exit 42; fi
case "$tool $*" in
  'git archive --format=tar HEAD') tar -cf - scripts infra ;;
  'docker context inspect '*) echo unix:///fixture ;;
  'docker run '*5432*) echo fresh-db ;;
  'docker run '*6379*) echo fresh-cache ;;
  'docker exec fresh-cache redis-cli ping') echo PONG ;;
  'docker port fresh-cache 6379/tcp') echo 127.0.0.1:5001 ;;
  'docker port fresh-db 5432/tcp') echo 127.0.0.1:5002 ;;
  'corepack pnpm test')
    [[ "$P13_DB" == fresh-db && "$PEOPLE_TEST_DB_PORT" == 5002 ]]
    [[ "$REDIS_URL" == redis://127.0.0.1:5001 && "$MAVEN_ARGS" == -o ]]
    [[ "$PWD" != "$HOME" && ! -e .env ]]
    if [[ -e "$HOME/fail" ]]; then exit 23; fi ;;
esac
""")
        tool.chmod(0o700)
        for name in ("git", "python3", "docker", "corepack"):
            (self.root / "bin" / name).symlink_to(tool)

    def validate(self, *, docs=False, code=0):
        (self.root / ".env").touch()
        env = dict(HOME=str(self.root), TMPDIR=str(self.root / "tmp"),
                   PATH=f"{self.root}/bin:{os.environ['PATH']}", P13_DB="existing", REDIS_URL="existing",
                   GH_TOKEN="existing", P12_RUNTIME_IDENTITIES="true", ILLAMHELP_DOCS_ONLY=str(int(docs)))
        result = subprocess.run(["bash", "scripts/validate-push.sh"], env=env, cwd=self.root,
                                capture_output=True, text=True, timeout=15)
        self.assertEqual(result.returncode, code, result.stderr)
        self.assertEqual(list((self.root / "tmp").iterdir()), [])
        return self.log.read_text()

    def test_docs_still_validate_catalogue_privacy_and_python_suites(self):
        checks = self.validate(docs=True)
        self.assertIn("scripts/qa_catalogue.py --check", checks)
        self.assertIn("scripts/privacy_register.py", checks)
        for suite in ("qa", "media", "capacity"):
            self.assertIn("unittest discover -s tests/" + suite, checks)
        self.assertNotIn("docker ", checks)

    def test_workspace_preserves_all_contracts_and_uses_fresh_services(self):
        checks = self.validate()
        for step in ("pnpm install --offline --frozen-lockfile", "pnpm lint", "pnpm typecheck",
                     "job_search_contract.py", "people_search_contract.py", "people_concurrency.py",
                     "pnpm test", "check_api_rebuild.py"):
            self.assertIn(step, checks)
        self.assertIn("docker stop fresh-cache fresh-db", checks)
        self.assertNotIn("existing", checks)

    def test_test_failure_blocks_push_and_stops_only_disposable_services(self):
        (self.root / "fail").touch()
        checks = self.validate(code=23)
        self.assertIn("docker stop fresh-cache fresh-db", checks)
        self.assertNotIn("check_api_rebuild.py", checks)

    def test_client_only_fixture_propagates_failure_and_cleans_up_redis(self):
        env = dict(HOME=str(self.root), PATH=f"{self.root}/bin:{os.environ['PATH']}")
        for code in (0, 23):
            with self.subTest(code=code):
                self.log.write_text("")
                result = subprocess.run([
                    "bash", "scripts/with-workspace-fixtures.sh", "--clients", "bash", "-c",
                    '[[ "$REDIS_URL" == redis://127.0.0.1:5001 ]] || exit 42; exit "$1"', "client", str(code)
                ], cwd=self.root, env=env, capture_output=True, text=True, timeout=15)
                self.assertEqual(result.returncode, code, result.stderr)
                checks = self.log.read_text()
                self.assertEqual(checks.count("docker run "), 1)
                self.assertIn("docker exec fresh-cache redis-cli ping", checks)
                self.assertNotIn("5432", checks)
                self.assertEqual(checks.splitlines()[-1], "docker stop fresh-cache")
