"""The disposable staff runner must refuse a developer tree before setup or cleanup."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


class StaffFixtureGuardTest(unittest.TestCase):
    def test_refuses_non_fixture_targets_before_docker_or_cleanup(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            scripts = root / "scripts"
            scripts.mkdir()
            for name in ("run-with-e2e-admin-env.sh", "e2e-admin-setup.sh", "keycloak-dev-bootstrap.sh"):
                shutil.copyfile(Path(__file__).resolve().parents[2] / "scripts" / name, scripts / name)
            (scripts / "e2e-admin-cleanup.sh").write_text("touch cleanup-ran\n")
            docker = root / "docker"
            docker.write_text("#!/bin/sh\ntouch docker-ran\nexit 1\n")
            docker.chmod(0o700)
            env_file = root / ".env"
            env_file.write_text("EXAMPLE=preserve\n")
            for fixture, command in [
                ("f" * 64, ["run-with-e2e-admin-env.sh", "true"]),
                ("f" * 64, ["e2e-admin-setup.sh", "--run"]),
                ("invalid", ["run-with-e2e-admin-env.sh", "true"]),
                ("invalid", ["keycloak-dev-bootstrap.sh"]),
            ]:
                with self.subTest(command=command, fixture=fixture):
                    env = dict(PATH=str(root) + os.pathsep + os.environ["PATH"],
                               ILLAMHELP_STAFF_FIXTURE_ID=fixture, KEYCLOAK_CONTAINER_NAME=fixture)
                    result = subprocess.run(["bash", scripts / command[0], *command[1:]], cwd=root,
                                            env=env, capture_output=True, timeout=5)
                    self.assertEqual(result.returncode, 1)
                    self.assertIn(b"Expected", result.stderr)
                    self.assertFalse((root / "docker-ran").exists())
                    self.assertFalse((root / "cleanup-ran").exists())
                    self.assertEqual(env_file.read_text(), "EXAMPLE=preserve\n")


class StaffProvisioningTest(unittest.TestCase):
    issuer = "a" * 64
    db = "b" * 64

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        scripts = self.root / "scripts"
        scripts.mkdir()
        for name in ("run-with-e2e-admin-env.sh", "e2e-admin-setup.sh", "e2e-admin-cleanup.sh",
                     "e2e-staff-fixture.sh", "e2e-staff-otp.cjs"):
            shutil.copyfile(Path(__file__).resolve().parents[2] / "scripts" / name, scripts / name)
        self.env = {
            "HOME": str(self.root), "PATH": str(self.root) + os.pathsep + os.environ["PATH"],
            "ILLAMHELP_STAFF_FIXTURE_ID": self.issuer, "KEYCLOAK_CONTAINER_NAME": self.issuer,
            "P13_DB": self.db, "ISSUER": self.issuer, "DB": self.db,
        }
        docker = self.root / "docker"
        docker.write_text(r"""#!/bin/bash
set -eu
if [[ -n "${E2E_ADMIN_PASSWORD:-}${E2E_SUPERVISOR_PASSWORD:-}${E2E_ADMIN_OTP_SECRET:-}${E2E_SUPERVISOR_OTP_SECRET:-}" ]]; then
  exit 3
fi
case "$1" in
  context) echo unix:///test.sock ;;
  port)
    if [[ "$3" == 5432/tcp ]]; then echo "${PORT:-127.0.0.1:55432}"; else echo 127.0.0.1:8080; fi ;;
  inspect)
    case "${!#}" in
      illamhelp-keycloak) echo "$ISSUER" ;;
      illamhelp-postgres) echo "$DB" ;;
      "$ISSUER")
        case "$*" in
          *compose.service*) echo 'true keycloak infra' ;;
          *compose.project*) echo 'infra' ;;
          *) echo 'true true staff-renewal' ;;
        esac ;;
      "$DB")
        case "$*" in
          *compose.service*) echo 'true postgres infra' ;;
          *staff-issuer*) echo "true true staff-renewal $ISSUER" ;;
          *) echo "${LABEL:-true true workspace-postgres}" ;;
        esac ;;
      *) exit 1 ;;
    esac ;;
  exec)
    echo "$*" >> "$HOME/calls"
    case "$*" in
      *"printenv POSTGRES_DB"*) echo "${DB_NAME:-postgres}" ;;
      *"printenv POSTGRES_USER"*) echo postgres ;;
      *psql*)
        if [[ "$*" != *"LIMIT 0"* ]]; then
          statement=$(cat)
          echo "$statement" >> "$HOME/sql"
          if [[ "$statement" == *"INSERT INTO users"* && -n "${FAIL_SQL:-}" ]]; then
            grep -qx 'GRANT_STARTED=yes' "$HOME/.cache/e2e-admin-state.env" || exit 5
            exit 1
          fi
          if [[ "$statement" == *"WITH pair AS"* ]]; then
            case "$FAIL_SQL" in
              before_commit) echo rolled_back ;;
              after_commit) echo committed ;;
              collision) echo unconfirmed ;;
              offline) exit 1 ;;
            esac
          fi
          if [[ "$statement" == *"UPDATE users"* ]]; then echo "${RETIRED:-2}"; fi
        fi ;;
      *"create users"*)
        node -e '
          const row = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
          const password = row.credentials.find(c => c.type === "password").value;
          const secret = JSON.parse(row.credentials.find(c => c.type === "otp").secretData).value;
          if (!password || !secret) process.exit(1);
          const digest = require("node:crypto").createHash("sha256").update(password + secret).digest("hex");
          const {username} = row;
          const email = process.env.ISSUER_REPLY === "collision" ? username + "@invalid.test" : row.email;
          const id = process.env.ISSUER_REPLY === "malformed" ? "" : require("node:crypto").randomUUID();
          require("node:fs").writeFileSync(process.env.HOME + "/" + username, JSON.stringify([{id, username, email, digest}]));
          if (process.env.ISSUER_REPLY) process.exit(1);
          console.log(id);
        ' ;;
      *"get users"*)
        for part in "$@"; do
          if [[ "$part" == username=* ]]; then cat "$HOME/${part#username=}"; fi
        done ;;
      *"delete users/"*) echo deleted >> "$HOME/deleted" ;;
      *"add-roles"*) if [[ "${FAIL_ROLE:-}" == yes ]]; then exit 1; fi ;;
      *"/bin/bash -ec"*) ;;
      *) exit 1 ;;
    esac ;;
  *) exit 1 ;;
esac
""")
        docker.chmod(0o700)

    def run_fixture(self, *args, **overrides):
        return subprocess.run(
            ["bash", "scripts/run-with-e2e-admin-env.sh", *args], cwd=self.root, text=True,
            env={**self.env, **overrides}, capture_output=True, timeout=15,
        )

    def test_wrong_db_label_or_non_loopback_stops_before_any_write(self):
        for override in ({"LABEL": "true false workspace-postgres"}, {"PORT": "0.0.0.0:5432"},
                         {"DOCKER_HOST": "tcp://example.invalid"}, {"P13_DB": ""}):
            with self.subTest(override=override):
                result = self.run_fixture("true", **override)
                self.assertEqual(result.returncode, 1)
                self.assertFalse((self.root / "calls").exists())
                self.assertFalse((self.root / ".cache").exists())

    def test_failed_child_still_retires_both_staff_and_preserves_the_failure(self):
        result = self.run_fixture("node", "-e", """
          const fs = require('node:fs'), assert = require('node:assert/strict');
          const { staffCode, supervisorCode } = require('./scripts/e2e-staff-otp.cjs');
          const env = process.env;
          assert.equal(fs.existsSync('.env'), false);
          assert.notEqual(env.E2E_ADMIN_USER_ID, env.E2E_SUPERVISOR_USER_ID);
          assert.notEqual(env.E2E_ADMIN_OTP_SECRET, env.E2E_SUPERVISOR_OTP_SECRET);
          for (const code of [staffCode(), supervisorCode()]) assert.match(code, /^[0-9]{6}$/);
          const receipt = fs.readFileSync('.cache/e2e-admin-state.env', 'utf8');
          const calls = fs.readFileSync('calls', 'utf8');
          for (const key of ['ADMIN', 'SUPERVISOR']) {
            assert.ok(receipt.includes(env['E2E_' + key + '_USER_ID']));
            const [identity] = JSON.parse(fs.readFileSync(env['E2E_' + key + '_USERNAME'], 'utf8'));
            const expected = env['E2E_' + key + '_PASSWORD'] + env['E2E_' + key + '_OTP_SECRET'];
            assert.equal(identity.digest, require('node:crypto').createHash('sha256').update(expected).digest('hex'));
            for (const field of ['PASSWORD', 'OTP_SECRET']) {
              const secret = env['E2E_' + key + '_' + field];
              assert.ok(secret && !(receipt + calls).includes(secret));
            }
          }
          process.exit(23);
        """)
        self.assertEqual(result.returncode, 23, result.stderr)
        self.assertEqual(result.stdout + result.stderr, "")
        self.assertFalse((self.root / ".cache/e2e-admin-state.env").exists())
        self.assertEqual((self.root / "deleted").read_text().splitlines(), ["deleted", "deleted"])
        sql = (self.root / "sql").read_text()
        self.assertIn("(:'verifier', 'verification'), (:'verifier', 'moderation'), "
                      "(:'verifier', 'badge'), (:'supervisor', 'assignment')", sql)
        self.assertIn("SET role='pending_email'", sql)
        self.assertIn("NOT EXISTS (SELECT FROM staff_review_grants", sql)
        self.assertIn("NOT EXISTS (SELECT FROM verification_requests WHERE assigned_verifier_user_id=u.id)", sql)
        self.assertIn("id=:'verifier' AND username=:'verifier_name'", sql)
        self.assertIn("id=:'supervisor' AND username=:'supervisor_name'", sql)

    def test_failed_grant_does_not_update_existing_users_or_run_the_child(self):
        result = self.run_fixture("touch", "child-ran", FAIL_SQL="before_commit")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.root / "child-ran").exists())
        self.assertEqual((self.root / "deleted").read_text().splitlines(), ["deleted", "deleted"])
        self.assertNotIn("UPDATE users", (self.root / "sql").read_text())
        self.assertFalse((self.root / ".cache/e2e-admin-state.env").exists())

    def test_lost_commit_reply_reconciles_the_exact_pair_and_retires_them(self):
        result = self.run_fixture("touch", "child-ran", FAIL_SQL="after_commit")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.root / "child-ran").exists())
        self.assertFalse((self.root / ".cache/e2e-admin-state.env").exists())
        self.assertEqual((self.root / "deleted").read_text().splitlines(), ["deleted", "deleted"])
        sql = (self.root / "sql").read_text()
        self.assertEqual(sql.count("pg_advisory_xact_lock(hashtextextended(:'verifier', 41))"), 2)
        self.assertIn("count(*) = 2 AND bool_and(role='admin'", sql)
        self.assertIn("id=:'verifier' AND username=:'verifier_name' AND duties=ARRAY['badge','moderation','verification']", sql)
        self.assertIn("id=:'supervisor' AND username=:'supervisor_name' AND duties=ARRAY['assignment']", sql)
        self.assertLess(sql.index("WITH pair AS"), sql.index("UPDATE users SET role='pending_email'"))

    def test_ambiguous_collision_never_mutates_existing_roles(self):
        result = self.run_fixture("touch", "child-ran", FAIL_SQL="collision")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.root / "child-ran").exists())
        self.assertIn("Staff cleanup incomplete", result.stderr)
        self.assertTrue((self.root / ".cache/e2e-admin-state.env").exists())
        self.assertNotIn("UPDATE users", (self.root / "sql").read_text())

    def test_compose_wrapper_does_not_rewrite_dotenv(self):
        local = self.root / ".env"
        local.write_text("UNRELATED=value\n")
        result = self.run_fixture("true", ILLAMHELP_STAFF_FIXTURE_ID="", KEYCLOAK_CONTAINER_NAME="", P13_DB="",
                                  DB_NAME="local_test_db")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(local.read_text(), "UNRELATED=value\n")
        self.assertEqual((self.root / "deleted").read_text().splitlines(), ["deleted", "deleted"])
        calls = (self.root / "calls").read_text()
        self.assertEqual(calls.count("-d local_test_db "), 3)

    def test_playwright_starts_compose_before_staff_logins_and_keeps_arguments(self):
        suite = Path(__file__).resolve().parents[2] / "scripts/run-playwright-suite.sh"
        shutil.copyfile(suite, self.root / "scripts" / suite.name)
        (self.root / "scripts/preflight.sh").write_text('echo preflight >> "$HOME/calls"\n')
        for name, text in (
            ("make", 'test -z "$E2E_SUPERVISOR_PASSWORD" && echo "$@" >> "$HOME/calls"'),
            ("corepack", 'test -n "$E2E_SUPERVISOR_PASSWORD" && echo "$@" >> "$HOME/calls"'),
        ):
            tool = self.root / name
            tool.write_text("#!/bin/bash\n" + text + "\n")
            tool.chmod(0o700)
        env = dict(self.env, ILLAMHELP_STAFF_FIXTURE_ID="", KEYCLOAK_CONTAINER_NAME="", P13_DB="",
                   E2E_SUPERVISOR_PASSWORD="inherited")
        subprocess.run(["bash", "scripts/run-playwright-suite.sh", "fixture.ts", "--project", "chromium"],
                       cwd=self.root, env=env, check=True, capture_output=True, timeout=15)
        calls = (self.root / "calls").read_text()
        self.assertTrue(calls.startswith("preflight\nup-core COMPOSE_PROJECT=illamhelp\n"))
        self.assertLess(calls.index("create users"), calls.index("pnpm exec playwright test -c fixture.ts --project chromium"))
        self.assertLess(calls.index("pnpm exec playwright"), calls.index("delete users/"))

    def test_cleanup_keeps_receipt_if_either_account_has_access(self):
        result = self.run_fixture("true", RETIRED="1")
        self.assertEqual(result.returncode, 1)
        self.assertIn("Staff cleanup incomplete", result.stderr)
        self.assertTrue((self.root / ".cache/e2e-admin-state.env").is_file())
        self.assertEqual((self.root / "deleted").read_text().splitlines(), ["deleted", "deleted"])

    def test_lost_issuer_reply_cleans_up_only_the_exact_tagged_identity(self):
        result = self.run_fixture("true", ISSUER_REPLY="lost")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((self.root / "deleted").read_text().strip(), "deleted")
        self.assertFalse((self.root / ".cache/e2e-admin-state.env").exists())
        self.assertFalse((self.root / "sql").exists())

    def test_lost_issuer_reply_retains_receipt_if_lookup_has_no_id(self):
        result = self.run_fixture("true", ISSUER_REPLY="malformed")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.root / "deleted").exists())
        self.assertIn("ADMIN_USERNAME=", (self.root / ".cache/e2e-admin-state.env").read_text())

    def test_lost_issuer_reply_preserves_collision_and_receipt(self):
        result = self.run_fixture("true", ISSUER_REPLY="collision")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.root / "deleted").exists())
        self.assertIn("ADMIN_USERNAME=", (self.root / ".cache/e2e-admin-state.env").read_text())
        self.assertFalse((self.root / "sql").exists())

    def test_role_failure_removes_the_created_account_without_database_writes(self):
        result = self.run_fixture("touch", "child-ran", FAIL_ROLE="yes")
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.root / "child-ran").exists())
        self.assertFalse((self.root / "sql").exists())
        self.assertEqual((self.root / "deleted").read_text().splitlines(), ["deleted"])

    def test_manual_cleanup_strips_both_credentials_and_only_their_environment_keys(self):
        local = self.root / ".env"
        local.write_text("UNRELATED=preserve\n")
        env = dict(self.env, ILLAMHELP_STAFF_FIXTURE_ID="", KEYCLOAK_CONTAINER_NAME="", P13_DB="")
        def run(script):
            return subprocess.run(["bash", "scripts/e2e-admin-" + script + ".sh"], cwd=self.root,
                                  env=env, capture_output=True, text=True, check=True, timeout=15)
        setup = run("setup")
        credentials = [line.split("=", 1)[1] for line in local.read_text().splitlines()
                       if "_PASSWORD=" in line or "_OTP_SECRET=" in line]
        self.assertEqual(len(credentials), 4)
        self.assertEqual(local.stat().st_mode & 0o777, 0o600)
        cleanup = run("cleanup")
        self.assertEqual(local.read_text(), "UNRELATED=preserve\n")
        self.assertFalse((self.root / ".cache/e2e-admin-state.env").exists())
        for value in credentials:
            self.assertNotIn(value, setup.stdout + setup.stderr + cleanup.stdout + cleanup.stderr)

    def test_launcher_strips_staff_credentials_before_starting_api(self):
        launcher = Path(__file__).resolve().parents[2] / "scripts/run-api.py"
        env = dict(self.env, E2E_ADMIN_OTP_SECRET="fixture", E2E_SUPERVISOR_PASSWORD="fixture",
                   SUPERVISOR_ACCESS_TOKEN="fixture", ADMIN_ACCESS_TOKEN="fixture")
        subprocess.run(["python3", "-B", launcher, "python3", "-B", "-c",
                        "import os; assert not any(k.startswith(('E2E_ADMIN_', 'E2E_SUPERVISOR_')) "
                        "or k.endswith('_ACCESS_TOKEN') for k in os.environ)"],
                       env=env, cwd=self.root, check=True, timeout=10)
