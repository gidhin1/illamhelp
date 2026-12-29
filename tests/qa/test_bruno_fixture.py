"""Keep Bruno's automatic identity review on a disposable local API."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
COLLECTION = ROOT / "bruno" / "illamhelp-api"


class BrunoFixtureTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        for name, code in [
            ("curl", r"""
if [ -n "${SEEKER_ACCESS_TOKEN:-}${PROVIDER_ACCESS_TOKEN:-}${ADMIN_ACCESS_TOKEN:-}${SUPERVISOR_ACCESS_TOKEN:-}" ]; then exit 3; fi
case "$*" in
  *"/auth/me"*)
    read -r header
    case "$header" in "Authorization: Bearer eyJhbGciOiJ0ZXN0In0.e30."*) ;; *) exit 4 ;; esac
    ;;
  *"/auth/login"*)
    node -e '
      const fs = require("node:fs");
      const body = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
      const role = body.username === "ops_admin_fixture" ? "admin" : "supervisor";
      if (body.password !== role + "-password" || !/^[0-9]{6}$/.test(body.otp)) process.exit(1);
      if (process.env.RETRY_CODE && role === "supervisor") {
        const fixture = require(process.env.RETRY_CODE);
        process.env.E2E_SUPERVISOR_OTP_SECRET = "2".repeat(48);
        if (body.otp !== fixture.supervisorCode()) process.exit(1);
        if (!fs.existsSync(process.env.HOME + "/waited")) {
          console.log("{}");
          console.log(429);
          process.exit(0);
        }
      }
      const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
      console.log(JSON.stringify({accessToken: [encode({alg: "test"}), encode({}), role].join(".")}));
      console.log(201);
    '
    exit $? ;;
esac
echo "${STATUS:-200}"
"""),
            ("bru", r"""
case "$SEEKER_ACCESS_TOKEN" in *.seeker) ;; *) exit 5 ;; esac
case "$PROVIDER_ACCESS_TOKEN" in *.provider) ;; *) exit 6 ;; esac
case "$ADMIN_ACCESS_TOKEN" in *.admin) ;; *) exit 7 ;; esac
case "$SUPERVISOR_ACCESS_TOKEN" in *.supervisor) ;; *) exit 8 ;; esac
"""),
        ]:
            binary = self.root / name
            binary.write_text("""#!/bin/sh
echo "$@" >> "$HOME/calls"
if env | grep -Eq '^(E2E_(ADMIN|SUPERVISOR)_(OTP_SECRET|PASSWORD)|(ADMIN|SUPERVISOR|SEEKER|PROVIDER)_PASSWORD)='; then
  exit 2
fi
""" + code)
            binary.chmod(0o700)
        self.env = {
            "HOME": str(self.root),
            "PATH": str(self.root) + os.pathsep + os.environ["PATH"],
            "BRU_BIN": str(self.root / "bru"),
            "BRUNO_USER_CACHE_FILE": str(self.root / "users"),
            "MEDIA_ID": "synthetic-document",
            "E2E_ADMIN_USERNAME": "ops_admin_fixture",
        }
        for role in ("SEEKER", "PROVIDER", "ADMIN", "SUPERVISOR"):
            self.env[role + "_ACCESS_TOKEN"] = "eyJhbGciOiJ0ZXN0In0.e30." + role.lower()

    def run_runner(self, **overrides):
        return subprocess.run(
            ["bash", ROOT / "scripts/run-bruno-e2e.sh"], cwd=self.root,
            env={**self.env, **overrides}, text=True, capture_output=True, timeout=10,
        )

    def test_refuses_remote_or_malformed_api_before_any_request(self):
        for url in (
            "https://example.invalid/api", "http://example.invalid:4000/api",
            "http://localhost.example.invalid:4000/api", "http://127.0.0.1:4000@example.invalid/api",
            "http://localhost:0/api", "http://localhost:65536/api",
            "http://127.0.0.1:4000/api?other", "http://localhost:4000/api/extra",
        ):
            with self.subTest(url=url):
                result = self.run_runner(BRUNO_BASE_URL=url)
                self.assertEqual(result.returncode, 1)
                self.assertIn("BRUNO_BASE_URL", result.stderr)
                self.assertFalse((self.root / "calls").exists())
                self.assertFalse((self.root / "users").exists())

    def test_refuses_remote_password_login_even_in_login_only_mode(self):
        result = self.run_runner(
            BRUNO_BASE_URL="http://example.invalid:4000/api", BRUNO_LOGIN_ONLY="true",
            SEEKER_ACCESS_TOKEN="", SEEKER_USERNAME="fixture", SEEKER_PASSWORD="synthetic",
        )
        self.assertEqual(result.returncode, 1)
        self.assertIn("BRUNO_BASE_URL", result.stderr)
        self.assertFalse((self.root / "calls").exists())

    def test_redirected_health_check_stops_before_token_validation(self):
        result = self.run_runner(STATUS="307")
        self.assertEqual(result.returncode, 1)
        health, = (self.root / "calls").read_text().splitlines()
        self.assertIn("http://localhost:4000/api/health", health)
        self.assertNotIn("Authorization", health)

    def test_loopback_tokens_and_existing_media_run_directly(self):
        for url in ("http://localhost:4000/api", "http://127.0.0.1:65535/api"):
            with self.subTest(url=url):
                calls = self.root / "calls"
                calls.write_text("")
                result = self.run_runner(BRUNO_BASE_URL=url)
                self.assertEqual(result.returncode, 0, result.stderr)
                health, seeker, provider, admin, supervisor, bru = calls.read_text().splitlines()
                self.assertIn(url + "/health", health)
                for request in (seeker, provider, admin, supervisor):
                    self.assertIn(url + "/auth/me", request)
                    self.assertTrue(request.startswith("--disable --noproxy * "))
                    self.assertIn("--header @-", request)
                self.assertIn("--noproxy", bru.split())
                self.assertIn("baseUrl=" + url, bru.split())
                self.assertIn("mediaId=synthetic-document", bru.split())
                self.assertIn("verifierUsername=ops_admin_fixture", bru.split())
                variables = (COLLECTION / "environments/local.bru").read_text()
                for role in ("seeker", "provider", "admin", "supervisor"):
                    name = role.upper() + "_ACCESS_TOKEN"
                    self.assertIn(role + "AccessToken: {{process.env." + name + "}}", variables)
                    self.assertNotIn(self.env[name], calls.read_text() + result.stdout + result.stderr)

    def test_two_staff_logins_keep_passwords_and_otp_secrets_out_of_client_processes(self):
        private = dict(E2E_ADMIN_PASSWORD="admin-password", E2E_ADMIN_OTP_SECRET="1" * 48,
                       E2E_SUPERVISOR_PASSWORD="supervisor-password", E2E_SUPERVISOR_OTP_SECRET="2" * 48)
        result = self.run_runner(**private, E2E_SUPERVISOR_USER_ID="generated",
                                 E2E_SUPERVISOR_USERNAME="ops_supervisor_fixture")
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = (self.root / "calls").read_text()
        self.assertEqual(calls.count("/auth/login"), 2)
        log = calls + (self.root / "users").read_text() + result.stdout + result.stderr
        for secret in private.values():
            self.assertNotIn(secret, log)
        self.assertNotIn("eyJhbGciOiJ0ZXN0In0", log)

    def test_staff_login_retry_waits_for_a_new_authenticator_window_and_regenerates_the_code(self):
        # Advance a fixture clock instead of sleeping through a real TOTP period.
        clock = self.root / "clock.cjs"
        clock.write_text('Date.now = () => require("node:fs").existsSync(process.env.HOME + "/waited") ? 61000 : 31000;')
        for name, command in [("date", "echo 31"), ("sleep", 'echo "$1" > "$HOME/waited"')]:
            tool = self.root / name
            tool.write_text("#!/bin/sh\n" + command + "\n")
            tool.chmod(0o700)
        result = self.run_runner(
            SUPERVISOR_ACCESS_TOKEN="", E2E_SUPERVISOR_USERNAME="ops_supervisor_fixture",
            E2E_SUPERVISOR_PASSWORD="supervisor-password", E2E_SUPERVISOR_OTP_SECRET="2" * 48,
            NODE_OPTIONS=f"--require={clock}", RETRY_CODE=str(ROOT / "scripts/e2e-staff-otp.cjs"),
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.root / "waited").read_text().strip(), "30")
        self.assertEqual((self.root / "calls").read_text().count("/auth/login"), 2)

    def test_fails_closed_on_reused_staff_bearer_without_printing_credentials(self):
        result = self.run_runner(SUPERVISOR_ACCESS_TOKEN=self.env["ADMIN_ACCESS_TOKEN"])
        self.assertEqual(result.returncode, 1)
        self.assertIn("separate staff tokens", result.stderr)
        self.assertNotIn("run requests", (self.root / "calls").read_text())
        result = self.run_runner(BRUNO_PRINT_EXPORTS="true", E2E_SUPERVISOR_PASSWORD="private-password")
        self.assertEqual(result.returncode, 0, result.stderr)
        for value in ("private-password", self.env["SUPERVISOR_ACCESS_TOKEN"], self.env["ADMIN_ACCESS_TOKEN"]):
            self.assertNotIn(value, result.stdout + result.stderr)

    def test_only_the_providers_current_document_can_be_assigned_and_reviewed(self):
        # Execute the real guards with fixture responses. No local API or credentials needed.
        script = """
          const assert = require("node:assert/strict"), fs = require("node:fs");
          const id = () => require("node:crypto").randomUUID();
          const request = id(), revision = id(), assignmentId = id(), member = id(), media = id();
          const env = {providerUserId: member, mediaId: media, verifierUsername: "ops_admin_test"};
          const vars = {};
          let next;
          const bru = {
            getVar: key => vars[key], setVar: (k, v) => vars[k] = v,
            getEnvVar: key => env[key], setEnvVar: (k, v) => env[k] = v,
            runner: {setNextRequest: name => next = name}
          };
          function run(prefix, body, status = 200) {
            const file = fs.readdirSync(".").find(name => name.startsWith(prefix + "-"));
            const hook = fs.readFileSync(file, "utf8").split("script:post-response ")[1];
            new Function("res", "bru", hook)({body, getStatus: () => status}, bru);
            return next;
          }
          const receipt = {id: request, userId: member, status: "pending",
            documentType: "government_id", documentMediaIds: [media]};
          for (const step of ["22", "23"]) {
            const status = step === "22" ? 200 : 201;
            for (const patch of [{userId: id()}, {documentMediaIds: [id()]}, {documentType: "other"}]) {
              assert.throws(() => run(step, {...receipt, ...patch}, status), /Assignment stopped/);
              assert.equal(next, null);
            }
            assert.equal(run(step, receipt, status), "Supervisor Assignments");
          }
          const row = {id: request, assignedVerifier: null, revision};
          assert.throws(() => run("23a", {items: [{...row, id: id()}]}));
          assert.throws(() => run("23a", {items: [{...row, assignedVerifier: "someone_else"}]}));
          assert.equal(run("23a", {items: [], nextCursor: "second"}), "Supervisor Assignments");
          assert.equal(run("23a", {items: [{...row, id: id()}, row]}), "Supervisor Assign Verifier");
          assert.equal(vars.assignmentRevision, revision);
          assert.throws(() => run("23b", {...row, assignedVerifier: env.verifierUsername}));
          const assigned = {...row, assignedVerifier: env.verifierUsername, revision: assignmentId};
          assert.equal(run("23b", assigned), "Admin Verifications List (Pending)");
          assert.equal(run("23a", {items: [assigned]}), "Admin Verifications List (Pending)");
          assert.throws(() => run("24", {items: [{...receipt, assignmentId, status: "under_review"}]}));
          assert.throws(() => run("24", {items: [{...receipt, assignmentId: revision}]}));
          assert.throws(() => run("24", {items: [{...receipt, userId: id(), assignmentId}]}));
          assert.equal(run("24", {items: [{...receipt, assignmentId}]}), "Admin Verification Review (Approve)");
          assert.equal(vars.assignmentId, assignmentId);
          const resumed = {...receipt, status: "under_review"};
          assert.equal(run("22", resumed), "Supervisor Assignments");
          assert.equal(run("23a", {items: [assigned]}), "Admin Verifications List (Pending)");
          assert.equal(run("24", {items: [{...resumed, assignmentId}]}), "Admin Verification Review (Approve)");
        """
        subprocess.run(["node", "-e", script], cwd=COLLECTION / "requests",
                       env={"PATH": os.environ["PATH"]}, check=True, timeout=10)

    def test_history_allows_prior_events_but_no_private_review_data(self):
        source = (COLLECTION / "requests/29-admin-timeline-member.bru").read_text()
        tests = source.split("tests {", 1)[1].split("\n}\n", 1)[0]
        script = """
          const assert = require("node:assert/strict");
          const bru = {getVar: name => "fixture-" + name, getEnvVar: name => "fixture-" + name};
          const expect = value => ({to: {
            be: {an(type) { assert.equal(Array.isArray(value) ? "array" : typeof value, type); }},
            equal(expected) { assert.equal(value, expected); }, include(expected) { assert(value.includes(expected)); }
          }});
          const test = (_, check) => check();
          const submitted = {eventType: "verification_request_submitted", metadata: {}};
          const approved = {eventType: "verification_request_approved", metadata: {}};
          const historical = {eventType: "member_verification_changed", metadata: {verified: false}};
          const timeline = {member: {publicUserId: bru.getEnvVar("providerPublicUserId")}, limit: 50,
            nextAccessRequestsCursor: null, nextConsentGrantsCursor: null, nextAuditEventsCursor: null,
            accessRequests: [], consentGrants: [], auditEvents: [approved, submitted, historical, submitted]};
          function check(body) {
            const res = {body, getStatus: () => 200};
        """ + tests + """
          }
          check(timeline);
          for (const patch of [
              {accessRequests: [{purpose: "private"}]}, {consentGrants: [{revokeReason: "private"}]},
              {auditEvents: [submitted]}, {auditEvents: [approved, {...submitted, metadata: {verificationRequestId: "private"}}]},
              {auditEvents: [approved, submitted, {...historical, metadata: {verified: false, extra: true}}]},
              {auditEvents: [approved, submitted, {eventType: "other", metadata: {verified: true}}]},
              {auditEvents: [approved, submitted, {eventType: "other", metadata: {}, id: "fixture-assignmentId"}]}
          ]) assert.throws(() => check({...timeline, ...patch}));
        """
        subprocess.run(["node", "-e", script], cwd=self.root, check=True, timeout=10)

    def test_collection_checks_resolved_url_and_disables_redirects(self):
        # Exercise the collection hook without requiring Bruno in the offline QA suite.
        hook = (COLLECTION / "collection.bru").read_text().removeprefix("script:pre-request ")
        script = "function guard(req, bru) " + hook + """
            const assert = require('node:assert/strict');
            function check(baseUrl) {
              let redirects;
              guard({
                getUrl: () => '{{baseUrl}}/admin/oversight/verifications/test/review',
                setMaxRedirects: value => { redirects = value; },
              }, { interpolate: url => url.replace('{{baseUrl}}', baseUrl) });
              return redirects;
            }
            assert.equal(check('http://localhost:4000/api'), 0);
            assert.equal(check('http://127.0.0.1:65535/api'), 0);
            assert.throws(() => check('http://example.invalid:4000/api'), /loopback/);
            assert.throws(() => check('http://localhost:4000@example.invalid/api'), /loopback/);
            assert.throws(() => check('http://127.0.0.1:65536/api'), /loopback/);
        """
        subprocess.run(["node", "-e", script], cwd=self.root,
                       env={"PATH": os.environ["PATH"]}, check=True, timeout=10)
