# Automation inventory and test commands

[Master plan](../../TEST_PLAN.md) · [Fixture guardrails](fixtures.md) · [Execution](execution.md) · [Dated local results](local-results.md)

## Paired simulator startup

Run `python3 -B -m unittest discover -s tests/qa -p 'test_lightweight_dev.py'` for isolated launcher checks. On macOS, run [the paired UI mode](../../mobile/README.md#paired-simulators-on-mac) with existing debug clients. Confirm both portrait windows are unobstructed, Metro listens on loopback only, both clients render and a second `make dev-simulators` reuses them. Check memory pressure during cold boot and after loading both bundles. With Metro stopped and the API unavailable, live mode must stop before booting a device. For an integration run, follow [lightweight provisioning](../../infra/README.md#lightweight-local-services). Confirm a second preparation refuses existing resources. Resume with `make backend-lite`, verify the API and ClamAV are healthy and check PostgreSQL search with OpenSearch stopped. Check `/api/health` from the Mac, Android emulator at `10.0.2.2:4000` and iPhone simulator at `127.0.0.1:4000`. Look for HTTP 200 and dependency status UP. A health check alone does not establish authenticated search. Compare the original project’s containers and volumes before and after. Keep the simulator checks separate from release and real-device evidence.

On the paired launcher, check that both debug clients can keep `/message` and `/inspector/device` open on the same loopback listener without relaying messages. Confirm that `/status` responds and repeated connection teardown does not exhaust local ports. Exercise the full API suite separately.

## Photo enlargement and staff dashboard

Run the [native action tests](../../mobile/tests/safety-actions.test.mjs) and [carousel tests](../../mobile/tests/card-growth.test.mjs) alongside the [dashboard tests](../../admin/src/app/page.test.tsx). Verify one photo control and measure caption contrast against its opaque background in both themes. Check a mixed gallery on both phones at default and doubled text sizes. Verify spoken focus and activation separately under TC-UXQ-006-A.

For TC-SCR-041-A use the [staff review fixture](../../tests/fixtures/staff_review.py) with the [admin browser suite](../../tests/playwright/admin/admin-e2e.spec.ts). Return offline from moderation, restore the connection and retry. Count queue links inside the main region independently of navigation. Check the [staff wording and layout suite](../../tests/playwright/language/staff-navigation.spec.ts) for narrow screens and expanded labels.

## Job results, invitations and profile galleries

Use the disposable database, Redis and search services supplied by the workspace fixture script. Run the [eligibility checks](../../api-java/src/test/java/com/illamhelp/api/jobs/SearchEligibilityHttpTest.java) with both provider settings, including an inaccessible first hit and a complete but outdated index. Check [Recommended](../../api-java/src/test/java/com/illamhelp/api/jobs/DiscoverRankingHttpTest.java) at 149, 150 and 151 jobs. Compare healthy bounded retrieval with [lost access and failures](../../api-java/src/test/java/com/illamhelp/api/jobs/DiscoverCandidatesHttpTest.java). The [comparison harness test](../../tests/qa/test_search_benchmark.py) checks expected provider calls. The pilot cannot qualify relevance or production latency.

Run the [two-member browser flow](../../tests/playwright/web/marketplace.spec.ts) with disposable signup, a loopback member site, API, identity service, local mailbox, storage and the media proxy. Set `PW_DISPOSABLE_SIGNUP=true` and `PW_WEB_BASE_URL` to the member origin. Use the web Playwright configuration with retries and recording disabled. At 390 and 1,366 pixels, exercise both themes. Confirm the sender sees a pending request, the recipient sees the incoming request and either member sees the existing relationship after acceptance. Retry the restricted gallery after acceptance, then confirm the empty owner gallery and a separate preview opened by member ID. A restricted gallery and a readable empty one must have distinct messages.

Run the [web gallery tests](../../web/src/components/media/ProfileGallery.test.tsx) and [native screen tests](../../mobile/tests/card-growth.test.mjs) for slow responses, retries, changed targets, account renewal and permission loss. On paired simulators, register two temporary members, verify their emails through the isolated mailbox, then send a request from Android. Check the request from iPhone and accept as the recipient. Confirm a single accepted relationship on both devices. On devices, repeat a send after a lost response, background the app while revoking access, then check both the profile and expanded People media. Record real-service and simulated outcomes separately.

## Confidential safety reports

Run [staff case tests](../../api-java/src/test/java/com/illamhelp/api/StaffSafetyHttpTest.java) and [reporter history](../../api-java/src/test/java/com/illamhelp/api/profiles/SafetyReportHttpTest.java) against fresh fixtures. Include simultaneous assignments, lost responses, reassignment, withdrawal of a duty, an expired or foreign cursor, a former applicant and a replaced invitation. Check both queues and each action after the conflict changes.

Use the [isolated staff and member journey](../../tests/playwright/README.md#assigned-safety-reports) in both themes. An ordinary staff login must have no access. A lead must see only routing fields. A responder must open the assigned case before acting. Confirm that hiding the tab clears private text and a stale decision fails. Reassignment prevents future reads and writes. It cannot retract text already delivered to a visible tab.

Reopen My reports as the reporter on member web, Android and iPhone after each change. Check the time, reference and status only. Switch accounts, restart the app and retry a lost response. Use synthetic notes without identifying text. Review retention separately because removing a connection or job can also remove evidence of a former participant.

## Staff assignments, playback and appeal capacity

Run the [full API fixtures](../../scripts/with-workspace-fixtures.sh) against a fresh schema. Include [staff access](../../api-java/src/test/java/com/illamhelp/api/StaffReviewAssignmentHttpTest.java), staff paging, audit, verification, media lifecycle and [appeal recovery](../../api-java/src/test/java/com/illamhelp/api/media/MediaRecoveryGrpcTest.java). Check concurrent assignments and stale revisions, removal and regrant, cross-case preview denial, media replacement, video confirmation, badge restrictions and the last public slot. Verify the [private fields register](../privacy/fields.csv) and generated [interface shapes](interface-shapes.md).

Use the [staff fixture](../../scripts/run-with-e2e-admin-env.sh) with disposable loopback services only. The supervisor assigns a synthetic case before the separate verifier reads it. Exercise both review queues, staff timeline redaction and the loss of a grant. Confirm cleanup after both success and failed setup. Use [Bruno](../../bruno/README.md) to check the packaged API and Playwright for end-to-end review. Test the video player and token rotation with `corepack pnpm --filter @illamhelp/admin test`. A confirmation records the reviewer’s statement. It cannot prove complete viewing.

## Job addresses, purpose and verification uploads

Use fresh SQL and Redis fixtures for [job authorization](../../api-java/src/test/java/com/illamhelp/api/jobs/BookingVerificationHttpTest.java), [purpose integrity](../../api-java/src/test/java/com/illamhelp/api/ConsentCommandHttpTest.java), [verification limits](../../api-java/src/test/java/com/illamhelp/api/MemberMutationContractHttpTest.java) and [address quotas](../../api-java/src/test/java/com/illamhelp/api/config/RedisQuotaIntegrationTest.java). Test location labels with the [search contract](../../tests/postgres/job_search_contract.py) and run the [ranking comparison](../../tests/postgres/evaluate_discover_ranking.py) on the fresh Discover capture.

On web and both phones confirm a single attachment on a later page. Change the selection and recheck confirmation. Compare the final IDs with the private review case. Open a job from each participant account and check grant, explicit read, blur, retry, pause and revocation. In Privacy verify that an incoming purpose is read-only. Use synthetic addresses and proof only.

## Language readiness

Run these checks from the root after installing the locked workspace dependencies. The scanner uses the web workspace's TypeScript parser. The QA suite includes the [source inventory](../language/inventory.md), [purpose reconciliation](../privacy/language-access.md) and [review evidence checks](../language/terminology.md). No live identity, member record, document or approval is needed.

```sh
python3 -B scripts/language_inventory.py --check
python3 -B scripts/notice_languages.py
python3 -B scripts/language_review.py
node scripts/language_messages.mjs --check
python3 -B -m unittest discover -s tests/qa -p 'test_*.py'
```

For TC-LNG-004-A, use the [private comparison procedure](../language/messages.md#inspect-one-language-privately). The automated suite uses disposable copies of the compiler and synthetic catalogues. Never supply real draft translations to CI. Compare the saved files with the release packages separately under TC-LNG-004-D.

To check delivery under TC-LNG-004-A, run `python3 -B tests/helm/check_workloads.py` with Helm and the Docker Compose plugin installed. It checks the two read-only mounts, the rendered ConfigMap bytes, realm selection and both storage settings without starting a cluster. Then run `python3 -B tests/overload/staff_renewal.py api-java/target/api-*.jar` with a freshly packaged API, local Docker, Node and Java 21. The fixture uses loopback, temporary accounts and a fresh issuer. It inspects the login and recovery forms without following redirects or sending credentials. A second empty realm enables registration, reset and a language menu only for the label check. The normal realm still runs the staff MFA and revocation tests. No staging credentials are needed.

To check the actual return to member web, use a clean local checkout without web dotenv files or deployed credentials. Install the workspace dependencies and the Playwright Chromium and WebKit browsers. Package the API, then run the following in that checkout.

```sh
NEXT_TELEMETRY_DISABLED=1 corepack pnpm --filter @illamhelp/web run build
python3 -B tests/overload/staff_renewal.py api-java/target/api-*.jar --member-return
```

This opt-in [browser check](../../tests/overload/member_return.mjs) creates a temporary password account on the disposable issuer using the same client configuration as Helm. It checks interrupted login, authorization code return with PKCE, policy links, explicit acceptance, sign-out, authenticated Discover and the deletion review page. It blocks external browser calls and deletion submissions. Retain only safe outcomes. This covers neither live social providers nor production HTTPS.

#### Hosted password recovery

To extend the same fixture with a local mailbox, build the production member web client and API as above. Run `python3 -B tests/overload/staff_renewal.py api-java/target/api-*.jar --member-recovery`. This includes `--member-return`. The [recovery test](../../tests/overload/member_recovery.mjs) needs the chart-pinned Mailpit image and the two Playwright browsers. The fixture exposes the inbox only on an ephemeral loopback port and keeps SMTP inside the disposable issuer's network namespace. It supplies the test sender directly to the existing member provisioning script.

Check the unknown and matching account responses, number and recipient of captured messages, mismatch guidance, consumed link and authenticated return. Require a successful current-member check and the signed-in job navigation, since a guest can see the Discover heading too. Verify the previous password fails and the replacement opens the same account. Retain only the stage and outcome. Never record passwords, account values, mail, cookies, full URLs, reset links or traces. Repeat with controlled HTTPS and the intended mail provider before qualifying external delivery. Check expired links, limits and each native return independently.

#### Email link expiry, account isolation and replay

For TC-IDN-007-B run `python3 -B tests/overload/staff_renewal.py api-java/target/api-*.jar --member-verification` with the same production build, browsers and disposable images. This includes the hosted password recovery exercise. The fixture checks the issuer container and both loopback bindings before shortening the lifetime of admin-generated actions in that disposable realm only. The app still sends its normal verification email.

The [verification exercise](../../tests/overload/member_verification.mjs) registers a different pending member for each engine. Wait for the actual expiry in the delivered action, check the issuer’s refusal and require an unverified login to return no credentials. Open the replacement action while another member is signed in. Check that the issuer session and identity cookies are unchanged. Recheck the signed-in member through the app after the attempt and after replay. Complete confirmation from an isolated browser context and require a fresh sign-in as the intended recipient. Treat missing mail, timeouts, redirects outside the issuer and a replay attempted after expiry as failures. The test forwards action cookies across one checked redirect within the disposable realm. This does not test browser enforcement of cookie attributes. Require a separate success marker from each browser. Preserve only the stage and result.

For TC-LNG-004-B, run `node tests/qa/language_messages.mjs integers` and `node tests/qa/language_messages.mjs format`. The first command compiles a synthetic badge and inbox for every allowed tag. It constructs independent reference formatters with Node’s full ICU data, removes the global `Intl` object during each trial and compares 204 whole counts per locale. The second checks literal values, isolation and safe failure. Repeat representative counts on each device engine and in the browser. Keep synthetic wording out of distribution builds.

For direct registration under TC-LNG-004-A, run [registration-language.spec.ts](../../tests/playwright/web/registration-language.spec.ts), the policy-link case in [web smoke](../../tests/playwright/web/smoke-suite.spec.ts) and the registration cases in [mobile smoke](../../tests/playwright/mobile/mobile-smoke.spec.ts) against disposable accounts. Exercise desktop and compact web in both themes. Verify the password hint, focus and error recovery, separate policy controls, explicit consent, the private inbox confirmation and authenticated navigation. On compact WebKit, open both policies while the analytics choice remains unanswered. Check that the prompt sits below the form. On Expo Web, verify the policy control exposes a checked state, then change forms and confirm both passwords and the agreement reset. Use the native component and simulator checks separately from Expo web.

For TC-LNG-004-A and TC-LNG-004-E, run the [shared sign-in checks](../../packages/shared-types/test/sign-in.test.ts), [member form](../../web/src/app/auth/login/LoginForm.test.tsx), [member access](../../web/src/components/session/RequireSession.test.tsx), [staff MFA](../../admin/src/app/auth/login/page.test.tsx), [staff access](../../admin/src/components/session/SessionProvider.test.tsx) and [phone session checks](../../mobile/tests/session-isolation.test.mjs) in their workspace suites. Check that a private error marker never replaces the approved guidance. Delay a reply, remove the instructions, render recovery and restore the instructions before releasing the reply. The old attempt must stay closed.

Use the disposable stack for the [member](../../tests/playwright/web/sign-in-language.spec.ts), [staff](../../tests/playwright/admin/admin-e2e.spec.ts) and [Expo Web](../../tests/playwright/mobile/auth-recovery.spec.ts) sign-in checks. Run the TC-LNG-004-E cases in Chromium and WebKit. Include the separate staff invalid credentials, protected navigation and successful MFA cases with a temporary operator. Check field focus, recovery and horizontal fit at desktop and compact widths in both themes. Keep traces and video off and capture only empty forms. Repeat member sign-in and recovery on the visible Android emulator and iPhone simulator. Record synthetic failures, real issuer exchanges and signed-device results separately.

For TC-LNG-004-E, run the [web registration tests](../../web/src/app/(mui)/auth/register/RegisterForm.test.tsx), [native registration tests](../../mobile/tests/registration-messages.test.mjs), [shared field checks](../../packages/shared-types/test/registration.test.ts), [web deletion tests](../../web/src/app/(mui)/delete-account/page.test.tsx) and [native component tests](../../mobile/tests/deletion-messages.test.mjs) with the corresponding workspace suites. Also run the [web setup tests](../../web/src/app/auth/onboarding/page.test.tsx), [native setup tests](../../mobile/tests/onboarding-messages.test.mjs) and [callback tests](../../mobile/tests/session-isolation.test.mjs). These suites use simulated requests. Check the packaged resource, missing fields and changes between review and confirmation. Component tests alone do not qualify signed devices.

Keep candidate exports and review materials out of CI. Follow the [language cases](cases/languages.md) for independent decisions, the complete signed-client matrix and translation qualification. Record these results separately from the [local checks](local-results.md#language-readiness).

The [compact member checks](../../tests/playwright/web/english-source.spec.ts) exercise the 320 CSS pixel view in both themes. The [mobile cases](../../tests/playwright/mobile/auth-recovery.spec.ts) check rejected sign-in after declining analytics and a separate form switch with the consent choice still open. Use the respective existing web and mobile suites. For simulator evidence repeat the same sequence with the analytics choice or recovery panel visible, then open Privacy Policy from registration. Check the bounds of the controls before submitting any information.

### Discover and job messages

For TC-LNG-004-A, B and E, run the [shared job tests](../../packages/shared-types/test/job-copy.test.ts), [Discover](../../web/src/app/(mui)/jobs/JobsWorkspace.test.tsx), [Job Details](../../web/src/app/(mui)/jobs/%5Bid%5D/page.test.tsx), both API client suites and [native component checks](../../mobile/tests/card-growth.test.mjs). Exercise the [ranking HTTP contract](../../api-java/src/test/java/com/illamhelp/api/jobs/DiscoverRankingHttpTest.java) against disposable PostgreSQL. Confirm an earlier review bundle fails after the wording changes.

Use the existing populated lists, applicant review, booking and recovery browser fixtures. Enable Recommended only in the dedicated test fixture. Check both themes, Back, failed page loads, cancellation and assignment. On each phone, inspect the public card, open details, start an application and return without submitting. Verify private street details stay off the card, the job title retains its script and the optional message and submit control are reachable. Keep synthetic screen captures and test data private. Record component fixtures separately from live service runs.

### Form layout checks

For TC-LNG-004-C, the existing QA suite compiles both generated samples and tests the readers for sign-in, staff access, native sign-in, registration, onboarding and deletion. The [native component tests](../../mobile/tests/registration-messages.test.mjs) exercise ordinary and enlarged text. Use the [local build instructions](../language/messages.md#form-layout-checks) for the separate browser run.

The [Playwright configuration](../../tests/playwright/playwright.language.config.ts) exercises [member and staff sign-in](../../tests/playwright/language/sign-in.spec.ts) and [registration](../../tests/playwright/language/registration.spec.ts) in Chromium and WebKit. Verify the theme, direction, field focus, visible validation feedback and whether actions can receive clicks. Use empty fields only. Keep all screenshots private. Compare the same member controls in both native simulators with the real input and button components. Review full labels, line endings, overlap and scrolling. Record any simulated requests and any untested device settings.

The [member navigation check](../../tests/playwright/language/navigation.spec.ts) is part of the same run. Inspect the icon rail at 768 px, open Jobs on the compact layout, change the theme, follow Posted by me and verify My Jobs and a single current child. Run the [staff component tests](../../admin/src/components/NavBar.test.tsx) for role names, denial and fallback sign-out. Use the [native shell tests](../../mobile/tests/navigation-messages.test.mjs) for routes, theme values, spoken names and mirrored gestures.

For [staff navigation and workspaces](../../tests/playwright/language/staff-navigation.spec.ts), use a packaged API, local Docker and the browser prerequisites above. From a clean committed tree run `python3 -B tests/overload/staff_renewal.py api-java/target/api-*.jar --staff-layouts`. It runs the browser suite in temporary copies. Each sample and engine gets a separate account through the existing local MFA wrapper. The browser signs in through the form, checks both themes at 1440, 768 and 320 px and signs out. At 1440 and 320 px it opens all four workspaces. The disposable API has an empty verification queue. The browser blocks the media endpoint on local port 1 so no credential can reach a developer’s proxy. Expect a dashboard retry, a disabled batch action and a moderation error. Check the empty audit search. Run the [populated staff fixture](../../tests/playwright/README.md) separately for live media and history. Check that single-word English tabs fit, long or mirrored labels remain within bounds and the bar leaves room for the last control. Compare each selected option to its available text width after padding, and check that search guidance remains readable below the field. The browser masks the temporary identifier. Keep all output private. The ordinary layout command alone does not cover signed-in staff.

For a scrollable form, compare the full-page overview with the overlapping `view-*.png` captures. Fixed navigation can cover text in the overview. Each text or password field must fit completely in at least one viewport and receive a hit at its centre. The browser pointer rests away from the controls during capture.

## API validation and uncertain actions

For TC-REL-004-A compare the [server replay](../../api-java/src/test/java/com/illamhelp/api/jobs/JobRecoveryHttpTest.java) with the [shared journal](../../packages/shared-types/test/member-commands.test.ts), [web client](../../web/src/lib/api.test.ts) and [mobile client](../../mobile/src/api.test.ts). A real server denial after commit and a simulated client denial test different boundaries. Run both. For the [browser exercise](../../tests/playwright/web/job-recovery.spec.ts), set `PW_DISPOSABLE_SIGNUP=true` only with a disposable loopback realm and API. Use the [recovery matrix](../../tests/playwright/README.md#recovery-matrix) against the production builds with retries off. The UI goes offline before sending, then the member checks their list and retries. It cannot establish whether the server would have committed a lost reply.

Use the database and identity fixtures below. Run `ApiBoundaryHttpTest`, `DocumentationExposureHttpTest`, `AuthRecoveryHttpTest`, `JobRecoveryHttpTest`, `ConnectionRecoveryHttpTest`, `StaffAuditHttpTest`, `MediaRecoveryGrpcTest`, `MemberMutationContractHttpTest`, `StaffPagingHttpTest`, `ConsentInputBoundaryTest`, `ConsentCommandHttpTest`, `ProfileSharingHttpTest` and `AdmissionHttpTest` with the Java suite. Compare [reviewed signatures](interface-shapes.md) with the test output. Investigate changes before amending the expected entries. Run the shared, media, web, admin and mobile suites for error handling. Run the member Playwright verification lifecycle with retries disabled, followed by the staff and Expo Web journeys. Use a fresh staff authenticator code per login.

For TC-IDN-009-A, run the [Metro settings regression](../../mobile/tests/metro-settings.test.mjs). Export Expo Web twice from the same checkout against different disposable API ports without clearing the cache. Confirm the second export references only the second test API. Register and sign out on both builds. Never point this rehearsal at a live service.

The registration and session case requires a disposable local realm from the existing Keycloak bootstrap, the matching runtime service and client secrets, `P12_RUNTIME_IDENTITIES=true` and `P12_KC` equal to the loopback `KEYCLOAK_URL`. Use only a new test realm. The database tests require the disposable `people_contract` database. The RPC fixture also requires the [storage wrapper](../../scripts/with-media-storage-fixture.sh). Report a missing fixture as skipped. Scanner verdicts in the RPC failure test are synthetic.

For TC-IDN-007-A and TC-INT-001-H70, use Node 24 and the private Mailpit attached to that issuer. Set `P12_MAILPIT` and `PW_MAILPIT_BASE_URL` to the same loopback inbox origin (default `http://127.0.0.1:8025`). Use `PW_DISPOSABLE_SIGNUP=true` for the browser checks. Run the web and Expo Web cases matching `registration blocks sign-in` with retries, video and traces off. Require an HTTP 202 receipt without credentials, denied access before confirmation and successful sign-in afterward. Check the second email after a valid password attempt and the hosted resend quota. Never record action links or inbox bodies. Dispose of the test stack and synthetic accounts after the run.

Run [RegistrationRecoveryHttpTest](../../api-java/src/test/java/com/illamhelp/api/RegistrationRecoveryHttpTest.java) with both fixtures. Require the real issuer case to run. Check that interrupted setup leaves no partial member, a password cannot claim an unfinished account and delayed registration cannot overwrite completed setup. Hosted recovery uses a simulated verified email claim. Exercise the email link separately before sign-off.

For TC-REL-004-A, TC-MOD-010-A and TC-VER-008-B, run the focused API checks from the project root with the local Maven cache and fixture images available.

```sh
bash scripts/with-workspace-fixtures.sh mvn -o -f api-java/pom.xml \
  -Dtest=StaffAuditHttpTest,ApiBoundaryHttpTest,MediaLifecycleIntegrationTest,MediaRecoveryGrpcTest test
```

Check the test totals and require zero skips for these four classes. [StaffAuditHttpTest](../../api-java/src/test/java/com/illamhelp/api/StaffAuditHttpTest.java) changes staff access during a storage check and verifies that no partial decision survives. [MediaRecoveryGrpcTest](../../api-java/src/test/java/com/illamhelp/api/media/MediaRecoveryGrpcTest.java) waits for both writers to reach PostgreSQL before releasing the lock. Only a deliberately dropped successful RPC counts as a lost reply.

For TC-QAQ-003-B run [the packaged rehearsal](../../tests/overload/rehearse.py) on the tested JAR. It checks the package and probes [the same paths](../../api-java/src/test/resources/api-documentation-paths.txt) on two replicas as a visitor. Run the Spring test for visitor and member, then repeat both roles through staging ingress. The schema fixture alone enables generation. For TC-VER-007-A run the approval and rejection journeys in [admin Chromium](../../tests/playwright/admin/admin-e2e.spec.ts) and compare with the direct API limits.

For each [operation](mutation-recovery.md), record the original intended action, observed state after recovery and count of durable effects without private request or response data. Distinguish disconnection before sending from a lost reply after commit. Test role removal or sign-out before reconciliation. Record missing variants as open.

## Member IDs and explicit service listings

Use a fresh workspace stack with the same issuer and storage setup as [API validation](#api-validation-and-uncertain-actions). Include the configured disposable issuer when checking sign-in by email. Confirm which fixtures ran and record skips.

- **TC-IDN-004-A** · Run `RegistrationRecoveryHttpTest`, `ConnectionRecoveryHttpTest`, `DashboardContactHttpTest` and `ApiBoundaryHttpTest`. Exercise the lower and upper ID limits, invalid characters, case-insensitive lookup, UUID-shaped public handles and the complete invite, accept, share, check and block sequence. The registration class raises only its own loopback test quota. Run the normal admission tests separately. Confirm the hosted member proxy permits a leading dot on a valid public profile read while rejecting malformed paths. For Bruno, use `providerPublicUserId` for invitation, profile and consent calls.
- **TC-PRF-008-A** · Run `RegistrationRecoveryHttpTest`, `ProfileSharingHttpTest`, `PeopleSearchHttpTest`, `ProfileTests` and `DiscoverRankingHttpTest`. Check both signup paths and a retry. An empty profile cannot appear in worker searches. Save an offering, change it, clear it, and check both a fresh query and a continuation. Verify the member stays available for permitted exact lookup. Try editing a city next to a service containing a comma.
- Run the [web](../../tests/playwright/web/smoke-suite.spec.ts) and [mobile](../../tests/playwright/mobile/mobile-smoke.spec.ts) smoke tests filtered to `TC-PRF-008-A`. A malformed quoted name should prevent saving. Confirm deleting the last offering clears the profile. Exercise the contact grant journeys using 64 characters on web and 41 on mobile. Check direct registration and hosted setup at 64 and 65 characters on both phones, including after the field loses focus. Record synthetic, live-service and physical-device evidence separately.

## Interrupted account cleanup

Use the fresh, disposable [workspace fixture](../../scripts/with-workspace-fixtures.sh). It provides PostgreSQL, scoped object storage, NATS and OpenSearch. Do not aim this exercise at an existing account or bucket.

```sh
bash scripts/with-workspace-fixtures.sh mvn -o -ntp -B -f api-java/pom.xml \
  -Dtest=AccountDeletionServiceTest,AccountDeletionCleanupTest,DeletionCheckpointIntegrationTest,DeletionUploadWindowIntegrationTest,VersionErasureTest,StorageServiceTest,DirectUploadContractTest,JobsSearchServiceTest,OutboxRelayIntegrationTest test
```

- **TC-ACC-005-A** · Pause one [worker](../../api-java/src/test/java/com/illamhelp/api/auth/DeletionCheckpointIntegrationTest.java) inside storage. Refuse a second claim before expiry. Expire the fixture lease, let a second worker encounter an outage, then release the first. Require the one-minute retry schedule, unchanged checkpoint and a single confirmed identity removal. A current token alone cannot complete either sweep out of order.
- **TC-ACC-005-B** · During a [paused issuer lookup](../../api-java/src/test/java/com/illamhelp/api/auth/DeletionUploadWindowIntegrationTest.java), reserve an upload, then finish the HTTP deletion. Require a queue timestamp after reservation, denied profile access and the exact 16-minute deadline. Use the signed ticket after the first pass and make only that queue entry due. Confirm the second pass removes the late upload, preserves a neighbouring key and clears the subject ID. The token decoder and issuer are simulated. The database and object store are real. The fixture advances the schedule without waiting 16 minutes. Separately run the mixed search and storage outage case on PostgreSQL. Require two sweeps of 17 keys, no second identity deletion and no completion until all search receipts arrive. Advance only the synthetic account’s timestamps.
- **TC-REL-004-A and TC-REL-007-A** · Use [controlled storage replies](../../api-java/src/test/java/com/illamhelp/api/storage/VersionErasureTest.java) and [search receipts](../../api-java/src/test/java/com/illamhelp/api/jobs/JobsSearchServiceTest.java) to exercise incomplete acknowledgements. Compare with [scoped version removal](../../api-java/src/test/java/com/illamhelp/api/storage/DirectUploadContractTest.java) and [live projection replay](../../api-java/src/test/java/com/illamhelp/api/events/OutboxRelayIntegrationTest.java). Confirm deployed search credentials can read metadata on each concrete target before rollout.

## Workload isolation

Use the [application chart](../../infra/kubernetes.md#workload-boundaries) for TC-OPS-006-A and the deployment portion of TC-OPS-007-B. `make k8s-template` and the existing CI Helm job run the [rendered workload checks](../../tests/helm/check_workloads.py) with Python and Helm. The script uses Helm’s parser, excludes Secret data from its result and needs no running cluster. It compares app and infrastructure selectors, ports, both directions, optional sign-in, search and scanning, TLS mounts, restricted pod settings and required and optional keys.

Run `python3 -B -m unittest discover -s tests/qa -p test_k8s_local_secret.py` for [synthetic provisioning](../../tests/qa/test_k8s_local_secret.py). Check missing, duplicate and malformed entries, UTF-8 and reserved characters, administrator reuse, projected key sets and the exact arguments sent to the test double. Never use a real environment file as a fixture.

Run `python3 -B tests/helm/check_service_startup.py -v` with Docker Compose, Helm and the pinned Redis, NATS, ClamAV and curl images already cached. The OpenSearch test first builds the local image from its pinned upstream base and checksum-verified Kafka client. This build may need network access. The [service tests](../../tests/helm/check_service_startup.py) compare Compose and Helm, then run isolated containers without published ports or image pulls. They verify readiness, credential handling, anonymous denial, authenticated access, NATS reload and OpenSearch health without an application login. They also run the HTTP smoke hook against three loopback listeners and start ClamAV with an empty volume, two initialization passes, a protocol ping, [a full upload boundary and signature age check](../SEARCH_MODERATION.md), a concurrent database reload and a clean synthetic scan at the chart’s 3 GiB limit with swap disabled. The rendered checks exercise preservation of updated databases. Run this separately from the chart rendering job.

### Disposable connection exercise

Use a new kind cluster with the existing local toolchain, a policy-capable network plugin, sufficient memory for the test pods and the cached Node base image from the web Dockerfile. Use a private temporary directory. The [probe](../../tests/helm/probe_routes.py) requires a single configuration file and a loopback `kind-illamhelp-ops-*` context. It creates two randomly named namespaces and no public endpoints. Remove the entire disposable cluster even after a failed run. Never reuse a staging namespace.

```bash
(
  set -euo pipefail
  umask 077
  fixture=$(mktemp -d)
  cluster="illamhelp-ops-$(openssl rand -hex 5)"
  export KUBECONFIG="$fixture/config"
  kind create cluster --name "$cluster" --wait 120s
  trap 'kind delete cluster --name "$cluster"; rm -f "$fixture/config" "$fixture/node.tar"; rmdir "$fixture"' EXIT
  docker image save --platform "linux/$(docker version --format '{{.Server.Arch}}')" \
    -o "$fixture/node.tar" node:24-trixie-slim
  kind load image-archive "$fixture/node.tar" --name "$cluster"
  python3 -B tests/helm/probe_routes.py
)
```

Require all 66 positive controls to respond before changing access. Apply the actual chart policies. Expect 33 permitted and 33 refused connections and a successful DNS lookup. Check non-root execution, read-only root, dropped capabilities, seccomp, privilege escalation, token absence and selected synthetic credentials inside all seven role pods. These peers exercise pod IP paths. Recheck the actual application images, service routing, TLS, controller identity, other policies, network plugin, external dependencies and signed route matrix separately. TC-OPS-007-A also requires a real credential change with overlapping instances and proof that retired values stop working.

### Operational alerts

Run these from the repository root. The [local receiver](../../tests/overload/alerts.py) uses elapsed seconds and two fixture responders. The [tabletop](incident-drill.md) covers five service incidents and checks the exposure against the [reporting ledger](../privacy/drills.md#parallel-incident-and-breach-clocks). All recipients are synthetic.

```sh
python3 -B tests/overload/alerts.py
python3 -B tests/overload/incident_drill.py
python3 -B -m unittest discover -s tests/qa -p test_operational_alerts.py
```

For TC-OPS-008-B use one cumulative counter per expected process, separated by lane and transport. Baseline at zero seconds, then observe every 60 seconds. Five consecutive positive intervals open one incident at 300 seconds. Missing samples, counter resets and process replacement break continuity. A flat, complete interval clears the alert. The exercise escalates a missed acknowledgement after 120 seconds. Verify the backup acknowledgement and one recovery receipt per notified responder. Never infer zero ready replicas from a missing probe.

Run the [packaged overload rehearsal](../../tests/overload/rehearse.py) on the tested API JAR for the second signal. It records actual readiness responses from both processes during a 60-second PostgreSQL pause. The synthetic receiver must observe exactly one opening, acknowledgement and recovery. Check live delivery and escalation separately with an approved destination.

## Request quotas and operator access

For TC-REL-011-A/B and the service portion of TC-OPS-008-A, use the disposable PostgreSQL and Redis fixture. Validate the test totals. Without loopback `REDIS_URL` or `PEOPLE_TEST_DB_PORT` the corresponding integration classes skip.

```sh
bash scripts/with-workspace-fixtures.sh mvn -o -B -ntp -f api-java/pom.xml \
  -Dtest=ConfigurationTest,TrustedClientAddressTest,LocalRateLimitStoreTest,RedisRateLimitStoreTest,RedisQuotaIntegrationTest,AdmissionHttpTest,StaffAuditHttpTest test
```

- [Redis quotas](../../api-java/src/test/java/com/illamhelp/api/config/RedisQuotaIntegrationTest.java) use two independent clients and test-only keys. The injected connection loss leaves the real counter intact. The test shortens only its own key to check expiry. [Local windows](../../api-java/src/test/java/com/illamhelp/api/config/LocalRateLimitStoreTest.java) use an injected clock for mixed deadlines and 10,000 live keys.
- [Proxy cases](../../api-java/src/test/java/com/illamhelp/api/config/TrustedClientAddressTest.java) cover direct connections, repeated headers, malformed chains and network prefixes. Repeat through the intended ingress with the deployed trust ranges.
- [Staff checks](../../api-java/src/test/java/com/illamhelp/api/StaffAuditHttpTest.java) request the index, detail and quota totals. Require the next read to fail with the same bearer after a role change or queued deletion. Repeat through the published ingress. Compare the full dashboard and responder inventory with OPS-008.

Run the [HTTP and gRPC-Web scenario](../../tests/overload/request-quotas.mjs) only on a fresh isolated stack. Use two processes of the same packaged API with shared PostgreSQL, Redis, Keycloak and storage. Run two instances of the existing Envoy configuration, each with a different API process as its media upstream. Keep default quota settings and no other clients. Set `PW_API_BASE_ORIGIN`, `QUOTA_SECOND_API`, `P12_KC`, `P12_MAILPIT`, `P12_S3`, `NEXT_PUBLIC_MEDIA_GRPC_WEB_URL` and `QUOTA_SECOND_GRPC_WEB` to the respective loopback origins in the form `http://127.0.0.1:port`. Run from the repository root with Node 24.

```sh
PW_DISPOSABLE_SIGNUP=true node tests/overload/request-quotas.mjs
```

Two synthetic registrations, empty validation requests and a single profile fixture exercise quota enforcement. Keep the fixture active through the 61-second reset check. The fixture owns both accounts and the object. Dispose of the test stack afterward. No live credentials are required. Check hosted identity, staff RPCs, ingress policy and real proxy forwarding separately.

## Interrupted media batches

For TC-REL-004-A and TC-MED-002-A, use the [profile recovery scenario](../../tests/playwright/web/profile-batch-recovery.spec.ts) with fresh loopback sign-up, storage and Envoy. Set `PW_WEB_BASE_URL`, `PW_API_BASE_URL` (including `/api`) and `NEXT_PUBLIC_MEDIA_GRPC_WEB_URL` to their `127.0.0.1` endpoints. Allow the test origin at storage and Envoy. Keep automatic scanning off to observe pending files. Use the Chromium and WebKit browser installations from Playwright.

```sh
PW_DISPOSABLE_SIGNUP=true PW_HEADLESS=true PW_VIDEO=off corepack pnpm exec playwright test \
  -c tests/playwright/playwright.web.config.ts tests/playwright/web/profile-batch-recovery.spec.ts --retries=0 --trace off
```

Require four passes, including compact WebKit and desktop Chromium in both themes. Inject a quota refusal on the second ticket and on the second confirmation. Two files must yield two storage PUTs and two pending IDs after reload. The [web component tests](../../web/src/components/media/MediaUploadRetry.test.tsx) and [mounted mobile tests](../../mobile/tests/upload-recovery.test.mjs) also cover Profile, Jobs and Verify. Repeat the device case on signed Android and iPhone builds with real pickers and interrupted connectivity.

## Blocking and confidential reports

Set both app and API URLs explicitly to `http://127.0.0.1` with their disposable ports. For member web use `PW_WEB_BASE_URL` and `PW_API_BASE_ORIGIN`. For [Expo Web reporting](../../tests/playwright/mobile/member-safety.spec.ts) use `PW_MOBILE_BASE_URL` and `PW_MOBILE_API_BASE_ORIGIN`. Confirm the clients were built against that same isolated API before enabling sign-up. Both suites skip unless `PW_DISPOSABLE_SIGNUP=true` and both configured hosts are loopback. Test recordings are disabled for these cases. Keep runner output private.

```sh
export PW_DISPOSABLE_SIGNUP=true PW_HEADLESS=true PW_VIDEO=off PW_REUSE_EXISTING_SERVERS=true
corepack pnpm exec playwright test -c tests/playwright/playwright.web.config.ts tests/playwright/web/member-safety.spec.ts --project=web-chromium --workers=1 --retries=0
corepack pnpm exec playwright test -c tests/playwright/playwright.mobile.config.ts tests/playwright/mobile/member-safety.spec.ts --project=mobile-web-chromium --workers=1 --retries=0
```

For TC-INT-006-H69 run `SafetyReportHttpTest`, `StaffAuditHttpTest`, `ConfigurationTest` and `ApiBoundaryHttpTest`. Check that the reporter can continue across clients, references never appear in the history request URL, unrelated callers see no evidence and a stale page restarts without disclosing another account’s position. Use the five-item boundary, equal creation times, a new arrival between reads, a modified or expired cursor, a second account and an exhausted read allowance. History and single-receipt reads share a limit independent of filing.

Use only disposable accounts on loopback. Run [member safety](../../tests/playwright/web/member-safety.spec.ts) with the web Playwright configuration, `PW_DISPOSABLE_SIGNUP=true`, one worker and retries disabled. The test creates two strangers through registration for each desktop Chromium and compact WebKit theme. Check receipt wrapping, confirmation and both directions of lookup after blocking. In Help, file by blocked member ID and reopen My reports after reload. Confirm the other account has an empty history. In light mode, add synthetic job, media and interaction references and navigate older and newest pages. Keep case references and cursors out of URLs and redact private screenshots. Also run the TC-CON-006-A connection lifecycle. Repeat on signed Android and iPhone builds before device acceptance.

Run [safety report](../../api-java/src/test/java/com/illamhelp/api/profiles/SafetyReportHttpTest.java), [connection recovery](../../api-java/src/test/java/com/illamhelp/api/ConnectionRecoveryHttpTest.java), [race](../../api-java/src/test/java/com/illamhelp/api/MemberCommandHttpTest.java) and [staff](../../api-java/src/test/java/com/illamhelp/api/StaffAuditHttpTest.java) suites with the fresh PostgreSQL fixtures. Run `node tests/postgres/profile_rotation.mjs` against the freshly packaged API. Require rollback on swapped report fields after the first page and confirm reporter deletion before restoring reads. Exclude notes, targets, case references and tokens from shared reports.

## Session expiry

For TC-SES-005-B start an isolated issuer, API and production member build on loopback using the existing disposable fixtures. Use direct registration with no real accounts. Run [account isolation](../../tests/playwright/web/account-isolation.spec.ts), [deletion confirmation](../../tests/playwright/web/deletion-session.spec.ts) and [private reporting](../../tests/playwright/web/member-safety.spec.ts) from the repository root.

```sh
PW_DISPOSABLE_SIGNUP=true PW_REUSE_EXISTING_SERVERS=true \
PW_WEB_BASE_URL=http://127.0.0.1:3100 PW_API_BASE_ORIGIN=http://127.0.0.1:4011 \
PW_E2E_ANALYTICS_CONSENT=denied PW_VIDEO=off PW_HEADLESS=true \
corepack pnpm exec playwright test -c tests/playwright/playwright.web.config.ts \
  tests/playwright/web/account-isolation.spec.ts tests/playwright/web/deletion-session.spec.ts \
  tests/playwright/web/member-safety.spec.ts --project=web-chromium --workers=1 --retries=0
```

The isolation spec runs desktop Chromium and launches compact WebKit in both themes. Switch between two users in two tabs while an edit and an unsubmitted photo are pending, navigate Back, then switch again with a private receipt open. Verify each user's own report, no retained file or draft, and a cleared deletion form on a login change. Check accepted deletion separately. Keep all run output private.

The [form component tests](../../web/src/app/%28mui%29/delete-account/page.test.tsx) control the delayed receipt for unchanged, replaced and signed-out sessions. Verify the reload action at 320 through 1440 pixels. The [proxy tests](../../web/src/lib/server/member-auth.test.ts) exercise marker validation. Run the [Redis test](../../web/src/lib/server/session-renewal.test.ts) with an isolated `REDIS_URL` to check rotation and logout. Run [the two-server cache check](../../tests/overload/web_cache.py) against a production build. It seeds disposable Redis sessions. Live issuer, signed device and recovery tests remain separate.

For TC-SES-007-A run the [member](../../web/src/lib/api.test.ts), [hosted sign-in](../../web/src/lib/server/member-auth.test.ts), [staff](../../admin/src/lib/api.test.ts), [media](../../packages/media-client/test/index.test.ts) and [native](../../mobile/src/session-refresh.test.ts) tests. Delay expiry until credentials change and verify that the current session survives. Check a hosted renewal, a second sign-in and an outage while checking the current login. Confirm a current denial still triggers recovery. Use the [staff session](../../admin/src/components/session/SessionProvider.test.tsx), [native app](../../mobile/tests/session-isolation.test.mjs) and [command journal](../../packages/shared-types/test/member-commands.test.ts) tests for stale dialogs, navigation and delayed commands. Repeat the [system scenario](cases/membership.md) with separate devices, including offline logout and remote revocation.

### Renewal and sign-out races

Run the [hosted deadline tests](../../web/src/lib/server/session-renewal.test.ts), [callback tests](../../web/src/lib/server/member-auth.test.ts) and [retirement tests](../../web/src/lib/server/login-replacement.test.ts) with a fresh Redis instance. Then run the [two-process rehearsal](../../tests/overload/web_cache.py) against the production web build. These are the same fixture and production checks used in CI. Run from the repository root with dependencies installed and local Docker available.

```sh
bash scripts/with-workspace-fixtures.sh corepack pnpm --dir web exec vitest run src/lib/server/session-renewal.test.ts src/lib/server/member-auth.test.ts src/lib/server/login-replacement.test.ts
corepack pnpm --filter @illamhelp/web build
python3 -B tests/overload/web_cache.py
```

Run Python with assertions enabled. The two-process test refuses optimized execution because it would skip the checks. For TC-SES-006-A, TC-SES-007-A and TC-REL-004-A, six reads share one exchange. The controlled issuer pauses while the second replica signs out or the refresh lease disappears. Neither server can use the retired login. Verify the second login independently. Run the live issuer checks separately.

For the application and issuer portions of TC-SES-002-B and TC-REL-004-A, use a packaged API, Java 21, Node, Python and local Docker. The [staff fixture](../../tests/overload/staff_renewal.py) runs the existing Keycloak bootstrap and MFA scripts in a temporary directory. It creates a separate loopback realm, database and Redis instance. The [role check](../../tests/overload/staff_renewal.mjs) checks each generated account and container before changing its role. The disposable wrapper passes the service secret to the bootstrap and API only. The staff test receives its generated login and OTP seed in its process environment. It checks that the temporary project has no dotenv file. The wrapper removes its fixtures on exit.

```sh
python3 -B tests/overload/staff_renewal.py api-java/target/api-*.jar
```

Require MFA and successful renewal on both accounts. First, verify an authorised decision against a control. Remove the application role before reviewing a different pending request. Require 403 on the decision, read, renewal and fresh MFA sign-in. Check that the pending request, badge, audit and notices are unchanged. On a separate identity remove only the Keycloak role. For each account, require 403 and `STAFF_ACCESS_UNAVAILABLE` on renewal and on a new login with a fresh MFA code. Check for an empty issuer session list after each denial. Replay must return 401. No denial may include credentials.

Append `--measure-bearer` to shorten the access token lifetime to 30 seconds in the disposable realm and time protected reads after issuer withdrawal. Record the interval between the last permitted read and the first denial. The test applies to the fixture’s issuer settings and clock tolerance. Run [admin session tests](../../admin/src/components/session/SessionProvider.test.tsx) and [transport checks](../../admin/src/lib/api.test.ts) for role loss, late responses, recovery and explicit sign-out.

Run [AuthRecoveryHttpTest](../../api-java/src/test/java/com/illamhelp/api/AuthRecoveryHttpTest.java) with the real loopback issuer and PostgreSQL fixtures described [above](#api-validation-and-uncertain-actions). Include `AuthTests`, `AdmissionHttpTest`, `AccountDeletionServiceTest` and `DeletionCheckpointIntegrationTest`. Pause before exchange and after the issuer has rotated the grant. Lose the successful logout reply. Require both grants to fail while an independent login for the same member still renews. The deletion test uses real HTTP and PostgreSQL with a controlled issuer fault.

Use the same disposable stack, direct member registration and the existing temporary staff MFA setup for the [member](../../tests/playwright/web/session-recovery.spec.ts) and [staff](../../tests/playwright/admin/admin-e2e.spec.ts) browser cases. Set the four loopback origins to match the running test servers. Confirm all targets belong to the disposable stack. Keep console output private. Never capture traces, video, credentials or response bodies.

```sh
export PW_DISPOSABLE_SIGNUP=true PW_REUSE_EXISTING_SERVERS=true PW_VIDEO=off PW_HEADLESS=true
export PW_WEB_BASE_URL=http://127.0.0.1:3100 PW_ADMIN_BASE_URL=http://127.0.0.1:3103
export PW_API_BASE_ORIGIN=http://127.0.0.1:4011 PW_ADMIN_API_BASE_ORIGIN=http://127.0.0.1:4011
export PW_API_BASE_URL="$PW_API_BASE_ORIGIN/api" PW_ADMIN_API_BASE_URL="$PW_ADMIN_API_BASE_ORIGIN/api"
PW_MEASURE_LOGOUT_WINDOW=true corepack pnpm exec playwright test -c tests/playwright/playwright.web.config.ts \
  tests/playwright/web/session-recovery.spec.ts --workers=1 --retries=0 --trace off
corepack pnpm exec playwright test -c tests/playwright/playwright.admin.config.ts \
  -g TC-SES-007-A --workers=1 --retries=0 --trace off
```

The two-tab checks wait for a pending Web Lock in desktop Chromium and compact WebKit before releasing the first renewal. The browser forces the initial expiry signal and delays or discards an actual renewal response. For the separate opt-in bearer measurement, start with an issuer whose lifetime including clock tolerance fits within seven minutes. Verify immediate refresh denial after confirmed logout and record the last 200 and first 401 for the previous bearer. Poll every five seconds and confirm a second 401. An outage or test timeout cannot prove revocation. Compare against the approved deployment policy separately.

## Login size and list growth

For TC-UXQ-009-A, build and start the member app in production mode on loopback from the same checkout. Keep the build in place. Run `node tests/capacity/login-budget.mjs http://127.0.0.1:3100` from the repository root. The [runner](../../tests/capacity/login-budget.mjs) matches the served build to the local build, opens five clean Chromium contexts and reports each initial script path and decoded size. A median above 632,005 bytes exits 1. An invalid measurement exits 2. Run `node --test tests/capacity/login-budget.test.mjs` for the evaluator checks.

### List query budgets

TC-NFR-007-A uses the [same synthetic cohort](../../api-java/src/test/resources/card-growth.sql) for browser checks, SQL plans and the [HTTP test](../../api-java/src/test/java/com/illamhelp/api/CardQueryBudgetHttpTest.java). Exactly 36 jobs and 36 workers stay in Pune at each size. Plumbing returns one match, painting ten, and electrical work twenty followed by five. Test both the first request and a repeat at 100 and 1,000 records per list.

| HTTP page | First page reads | Continuation reads | Timeout commands, first / continuation |
|---|---:|---:|---:|
| Discover · Newest | 6 | 6 | 5 / 5 |
| Discover · Recommended | 8 | 3 | 7 / 2 |
| People · Workers | 3 | 2 | 0 / 0 |

Every read total includes the membership check. Ranked continuations reuse the saved order and recheck visibility. Each request without current acceptance must stop after one read. The [test recorder](../../api-java/src/test/java/com/illamhelp/api/CardQueryTrace.java) counts synchronous JDBC executions from the filter through response handling. It excludes unrelated workers, transaction protocol messages and operations inside a database function. A different statement count requires reviewing the plan and the reason for the change. Require zero unclassified executions.

The HTTP test runs in the normal workspace suite. The following focused run also records body bytes and local elapsed microseconds with the recorder enabled. Times include the loopback request and completion of the filter. The test uses local PostgreSQL and Redis with a simulated JWT decoder. Run the [buffer check](../../tests/postgres/card_cache.py) separately on the same machine.

```sh
bash scripts/with-workspace-fixtures.sh mvn -o -f api-java/pom.xml \
  -Dtest=CardQueryBudgetHttpTest -Dillamhelp.test.cardTrace=true test
bash scripts/with-workspace-fixtures.sh python3 -B tests/postgres/card_cache.py
```

The buffer check creates a separate database copy for each size, trade and list, using only the disposable workspace PostgreSQL container. A copy must have zero resident PostgreSQL buffers before connection. Replay the selected Newest and worker SQL stages twice, including continuations. Require at least one measured shared read on the first pass. Record actual reads on the repeat. The operating system cache may already contain file data. This exercise measures database buffers only. The wrapper removes its temporary services on exit.

### Native list requests

Run `corepack pnpm --dir mobile exec vitest run tests/card-growth.test.mjs` for the [shared Android and iPhone screens](../../mobile/tests/card-growth.test.mjs). Each platform configuration loads Discover and People, enters the Pune filters and checks the visible card order for 1, 10 and 25 matches. Switch from Newest to Recommended and load the continuation for every 25-card result. Require exactly one authenticated list request per page. Count the unfiltered Discover load and incoming, sent and accepted relationship loads separately.

These tests substitute host controls and the network transport. They exercise the screen, pager and client code with controlled responses. For device qualification, run the two inventory sizes against the isolated API on agreed devices and measure the actual network requests, startup and render durations separately.

### Browser and query plan comparison

For TC-NFR-007-A use the existing local provisioning process with a new, disposable Keycloak realm and PostgreSQL database named `illamhelp_cards_local`. Point the API at that database and the production member build at that API. Use direct sign-in, an empty member directory and no existing jobs. Set `P13_DB` to the PostgreSQL container ID. The example uses API port 4011 and member port 3100. Use a fresh viewer for each run. Keep its credentials in the test environment and reports in the ignored private folder.

```sh
(
set -eu
umask 077
mkdir -p reports/qa/private
out=$(mktemp -d "$PWD/reports/qa/private/cards.XXXXXXXX")
export PW_WEB_BASE_URL=http://127.0.0.1:3100
PW_LIST_QA_USER="qa$(openssl rand -hex 5)"
PW_LIST_QA_PASSWORD="Qa$(openssl rand -hex 12)3"
export PW_LIST_QA_USER PW_LIST_QA_PASSWORD
for size in 100 1000; do
  expand=""
  if [ "$size" = 1000 ]; then
    # Both engines share the same viewer. Let the 60-second search window expire.
    sleep 61
    expand=--expand
  fi
  python3 -B tests/fixtures/card_growth.py --postgres-container "$P13_DB" \
    --api-port 4011 $expand
  PW_CARD_INVENTORY="$size" PLAYWRIGHT_JSON_OUTPUT_NAME="$out/card-$size.json" \
    corepack pnpm exec playwright test -c tests/playwright/playwright.cards.config.ts \
      --output "$out/run-$size" --reporter=list,json
  python3 -B tests/postgres/card_growth.py --postgres-container "$P13_DB" \
    --inventory "$size" > "$out/card-sql-$size.json"
done
)
```

The [fixture](../../tests/fixtures/card_growth.py) keeps 36 Pune pairs fixed and adds newer Mumbai pairs. The [browser test](../../tests/playwright/web/card-growth.spec.ts) checks exact card sets, paging and request counts. Its [configuration](../../tests/playwright/playwright.cards.config.ts) uses Chromium and WebKit serially against the local member build, without starting development servers. Both engines together make 76 search requests per size including setup. Keep the two sizes in separate rate-limit windows.

Compare the `card-growth` attachments with the [read-only plans](../../tests/postgres/card_growth.py). Plan steps replay repository SQL independently of the browser. They exclude session, permission-independent infrastructure and unrelated queries. Repeated searches do not prove cold-cache behaviour. Destroy the disposable environment after the run and keep only redacted measurements.

## Personal data and processors

Run from the repository root with Python 3.10 or later. CI discovers the [field](../../tests/qa/test_privacy_fields.py), [documentary](../../tests/qa/test_privacy_register.py), [processor exit](../../tests/qa/test_processor_exit.py) and [rights and breach](../../tests/qa/test_privacy_drills.py) tests through the existing QA suite. They use source declarations and synthetic fixtures.

```sh
python3 -B scripts/privacy_register.py
python3 -B -m unittest discover -s tests/qa -p 'test_privacy*.py'
python3 -B -m unittest discover -s tests/qa -p 'test_ict_log_retention.py'
python3 -B tests/overload/reporting_drill.py
python3 -B -m unittest discover -s tests/qa -p 'test_processor_exit.py'
```

The [register](../privacy/README.md) must match the reviewed schema, HTTP records, messages, copies and controls. An invalid register exits 1. Reconcile every new class, processing boundary and copy before accepting changes. Repeat the manual review of nested values, logs, deployed processors and key custody.

Run the separate first-collection check for the intended India date. These dates exercise the source review and future transition.

```sh
python3 -B scripts/privacy_register.py --collection 2026-12-16
python3 -B scripts/privacy_register.py --collection 2027-05-13
```

Exit 2 means collection is blocked. An exit of 0 still requires independent review of the actual evidence, deployed controls and sign-offs. Preserve full results in restricted storage. Record TC-DAT-001-A, TC-DAT-006-A, TC-IND-002-A and TC-IND-002-B separately. For TC-IND-006-A/B, TC-IND-007-A and TC-OPS-013-A distinguish local simulations from witnessed exercises. Check the [clock and retention boundaries](../privacy/drills.md) before attaching restricted references. Omit any pass credit for unperformed supplier, legal or operational steps.

## Shared contact edits, data quality and key recovery

Run the [profile API tests](../../api-java/src/test/java/com/illamhelp/api/ProfileSharingHttpTest.java), [data invariants](../../api-java/src/test/java/com/illamhelp/api/DataQualityHttpTest.java) and [rotation tests](../../api-java/src/test/java/com/illamhelp/api/profiles/ProfileKeyRotationTest.java) with the fresh PostgreSQL, media and identity fixtures described below. A skipped database case gives no evidence. Filter the member and Expo Web Playwright suites by `TC-CON-009-A|TC-PRF-009-A|TC-PRF-009-B` with retries disabled. Check the [labelled data controls](fixture-provenance.md) separately.

The existing CI quality job runs the following rehearsal after packaging. Local execution needs Docker, Java, Node and OpenSSL. It starts a private disposable PostgreSQL instance and exercises the actual API jar without reading application credentials. It does not qualify hosted key custody.

```sh
mvn -f api-java/pom.xml -DskipTests package
node tests/postgres/profile_rotation.mjs
```

Use the [maintenance procedure](../privacy/profile-keys.md) for the operator checks. Never point a test fixture at an existing data store.

The traceability generator links explicit IDs in Playwright test names (including paired actors), individual component tests (including `mobile/tests/*.test.mjs`), JUnit display names and annotated QA tests. Put the ID in the individual title. Component tests can put a literal data table above the title. A suite heading alone cannot establish coverage. A multi-case journey still requires review of the individual outcomes. Automatic results intake accepts only an unambiguous case ID.

## Staff backlog and media safety

### Video duration and retry recovery

Run from the repository root with installed dependencies, Docker, FFmpeg and ffprobe. The [fixture runner](../../scripts/with-workspace-fixtures.sh) supplies isolated database and storage services. Set `ILLAMHELP_PHOTO_SMOKE_CLAMD_PORT` to the disposable local ClamAV port for real malware scanning. Without it the duration test substitutes a clean scan. Record that distinction and inspect skips before accepting the result.

```sh
VIDEO_FFMPEG_EXECUTABLE="$(command -v ffmpeg)" \
VIDEO_FFPROBE_EXECUTABLE="$(command -v ffprobe)" \
  bash scripts/with-workspace-fixtures.sh mvn -o -ntp -B -f api-java/pom.xml \
  -Dtest=MediaLifecycleIntegrationTest,MediaDerivativeEncoderTest,MediaModerationServiceTest,ClamAvMediaScannerTest,VideoContentScannerTest test
bash scripts/with-workspace-fixtures.sh --clients corepack pnpm -r test
```

- **TC-MOD-002-A, TC-MOD-007-A** · Generate MP4 sources at 59, 60 and 61 seconds. The first two should reach staff review. At 61 seconds, confirm one terminal technical decision for a profile at 60 fps, a job at 1 fps and a private verification document at 1 fps. Check a short video with a long subtitle, incomplete decoding, contradictory timing, source replacement and lease loss. None may cause a false duration rejection.
- **TC-MOD-011-A** · Replay completion and poll again. Require one rejection alert, persistent trim guidance, no appeal, no review copy and no public access. Reopen each owner screen. In Verify, check both a document ready to submit and an active request. Leave the request status unchanged. While pending or under review, explain that replacement is available when the request shows “Needs changes”. Keep replacement controls hidden until resubmission is allowed. Check the staff reason label separately. Use a different member to confirm that the private evidence remains inaccessible.

### Staff review checks

For TC-MED-017-A, include FFmpeg and ffprobe in the storage-backed lifecycle run. Check that the tagged photo, tagged movie and visible address cases all ran. For TC-MOD-011-A, run the [admin browser suite](../../tests/playwright/admin/admin-e2e.spec.ts) with `-g TC-MOD-011-A --retries=0` on a fresh local stack with working media processing and staff MFA. Check both owner histories after reload, the empty approved galleries and one matching alert each. The normal fixture has no audio. A speech fixture requires a separate run. Run [the mobile component checks](../../mobile/tests/media-feedback.test.mjs) with `corepack pnpm --dir mobile exec vitest run tests/media-feedback.test.mjs`. Repeat the owner journey on signed Android and iPhone builds to verify real restart and layout behaviour.

Follow the [isolated staff fixture](../../tests/playwright/README.md#staff-queue-and-preview-checks) for a dedicated fresh database, staff MFA and versioned storage. Use `PW_STAFF_REVIEW_FIXTURE=true` and the `staff backlog` filter only with this fixture. The [browser group](../../tests/playwright/admin/admin-e2e.spec.ts) reports four cases separately in both themes at two widths. TC-SCR-041-A checks one queue link in the main region, the five-row filter, exact totals, shortcuts, keyboard reset, motion preferences, the 719/720 px layout boundary, the expanded sidebar and offline recovery. The four dashboard requests share an eight-second deadline. Verify cancellation and unchanged sign-in with the [media transport test](../../packages/media-client/test/index.test.ts). TC-SCR-042-A checks moderation filters, paging and previews. TC-SCR-044-A covers [verification search](../../tests/playwright/admin/staff-verification.ts). TC-SCR-047-A covers [audit history and changing members](../../tests/playwright/admin/staff-audit.ts). Check the [filter threshold and data scope](../../admin/src/components/ui/VisibleRows.test.tsx) at four and five rows. Also run the [staff queue unit tests](../../admin/src/lib/review.test.ts) for exact 250 ms timing and late responses.

Run the same [disposable services as CI](../../.github/workflows/ci.yml) with `scripts/with-media-storage-fixture.sh` and `scripts/with-outbox-fixtures.sh` for the full API suite. [Lifecycle integration](../../api-java/src/test/java/com/illamhelp/api/media/MediaLifecycleIntegrationTest.java) covers private holds, recovery, real JPEG generation, pinned downloads, orphan cleanup, early notifications and the 23-check batch. [Paging](../../api-java/src/test/java/com/illamhelp/api/StaffPagingHttpTest.java) covers server scope and tied timestamps. [Audit and decision tests](../../api-java/src/test/java/com/illamhelp/api/StaffAuditHttpTest.java) check replacement in flight and exact replay. [Encoder tests](../../api-java/src/test/java/com/illamhelp/api/media/MediaDerivativeEncoderTest.java) need FFmpeg and ffprobe for the tagged and silent video cases. Check the skip count before claiming video coverage.

## Current automation

Test files are entry points. Review their assertions, selected projects, environment and skips. The [matrix](traceability.csv) links case IDs in named shared-unit and Playwright tests. One case may have separate web and Expo assertions. Blank automation cells mean mapping to a particular assertion remains unverified. They do not imply absence of existing coverage.

| Capability | Existing evidence to run or extend | Additional proof required |
|---|---|---|
| Identity, accounts and role scope | [Auth](../../api-java/src/test/java/com/illamhelp/api/auth/AuthTests.java), [onboarding](../../api-java/src/test/java/com/illamhelp/api/auth/MemberOnboardingTest.java), [access](../../api-java/src/test/java/com/illamhelp/api/AccessRevocationHttpTest.java), [Redis renewal](../../web/src/lib/server/session-renewal.test.ts), [hosted mobile](../../mobile/src/hosted-auth.test.ts) | Real issuer, secure callback, password reset inbox, link and unlink, staff MFA, role revocation and loss of access across devices |
| Exit and storage | [Deletion checkpoints](../../api-java/src/test/java/com/illamhelp/api/auth/DeletionCheckpointIntegrationTest.java), [cleanup](../../api-java/src/test/java/com/illamhelp/api/auth/AccountDeletionCleanupTest.java), [direct upload](../../api-java/src/test/java/com/illamhelp/api/storage/DirectUploadContractTest.java) | Hosted dependencies, linked accounts, all versions, legal holds, restored backup and participant history |
| Consent and privacy | [Consent](../../api-java/src/test/java/com/illamhelp/api/consent/ConsentTests.java), [staff audit](../../api-java/src/test/java/com/illamhelp/api/StaffAuditHttpTest.java), [analytics](../../tests/playwright/web/analytics.spec.ts), [verification tests](../../api-java/src/test/java/com/illamhelp/api/profiles/VerificationServiceTest.java) | Refusal, concurrent block, server choice enforcement, cross-device telemetry revocation and actual restricted response fields |
| Shared clients | [Shared regressions](../../packages/shared-types/test/qa-journeys.test.ts), [workflow contracts](../../packages/shared-types/test/workflow-contracts.test.ts), [commands](../../packages/shared-types/test/member-commands.test.ts), [web primitives](../../web/src/components/ui/primitives.test.tsx), [Android](../../mobile/src/api.android.test.ts), [admin API](../../admin/src/lib/api.test.ts) | Verify installed build, shared tokens, native layout and server-side enforcement independently |
| Jobs and People | [Jobs](../../api-java/src/test/java/com/illamhelp/api/jobs/JobsTests.java), [command replay](../../api-java/src/test/java/com/illamhelp/api/MemberCommandHttpTest.java), [paged windows](../../api-java/src/test/java/com/illamhelp/api/common/RankedPagingHttpTest.java), [People](../../api-java/src/test/java/com/illamhelp/api/connections/PeopleSearchHttpTest.java), [list journeys](../../tests/playwright/web/list-journeys.spec.ts) | Missed candidates beyond limits, current worker eligibility, full state table under contention, unauthorized direct links and stranded bookings |
| Search and scale | [General search contract](../../tests/postgres/job_search_contract.py), [People contract](../../tests/postgres/people_search_contract.py), [contention](../../tests/postgres/people_concurrency.py), [provider comparison](../../tests/postgres/compare_job_search.py), [Discover grading](../../tests/postgres/evaluate_discover_ranking.py), [Redis cost](../../tests/redis/ranked_window_memory.py) | Approved forecast, exact DB plans, memory, cost and independent judgement per group. Authored pilot grades are limited fixtures. |
| Media and trust | [RPC client](../../packages/media-client/test/index.test.ts), [photo](../../api-java/src/test/java/com/illamhelp/api/media/PhotoContentScannerTest.java), [video](../../api-java/src/test/java/com/illamhelp/api/media/VideoContentScannerTest.java), [audio](../../api-java/src/test/java/com/illamhelp/api/media/VideoAudioScannerTest.java), [media lifecycle](../../api-java/src/test/java/com/illamhelp/api/media/MediaLifecycleIntegrationTest.java), [qualification](../../tests/media/qualify_moderation.py) | Byte authentication, safe document lane, rejection and outage handling, timestamped playback and eligibility on real phones, independently graded decisions |
| UI and accessibility | [Member](../../tests/playwright/web/full-flow.spec.ts), [profile media](../../tests/playwright/web/profile-media.spec.ts), [admin](../../tests/playwright/admin/admin-e2e.spec.ts), [Expo Web](../../tests/playwright/mobile/mobile-full-flow.spec.ts), [viewport tests](../../tests/playwright/migration/), [accessibility](../../tests/playwright/migration/accessibility.spec.ts) | Physical devices, human assistive-technology and usability trials, both themes, all controls and populated states |
| Event reliability and deployment | [Outbox](../../api-java/src/test/java/com/illamhelp/api/events/OutboxRelayIntegrationTest.java), [admission](../../api-java/src/test/java/com/illamhelp/api/config/AdmissionHttpTest.java), [identities](../../api-java/src/test/java/com/illamhelp/api/RuntimeIdentityTest.java), [worker separation](../../tests/media/rehearse_worker_roles.py), [overload](../../tests/overload/rehearse.py), [cache](../../tests/overload/web_cache.py), [load](../../tests/capacity/marketplace.py) | Production-like recovery, processor exercise, actual paging and error budgets under representative workload. Distinguish driver unit checks from load generation. |

## Local deterministic checks

Match [workspace scripts and pins](../../package.json), JDK 21 and the repository Node setting. Complete [workspace setup](../../README.md#start-locally). To match CI dependency resolution, use `corepack pnpm install --frozen-lockfile` for the install step. Inspect test reports for omissions and environment-based skips.

```sh
python3 -B scripts/qa_catalogue.py --check
python3 -B -m unittest discover -s tests/qa -p 'test_*.py'
python3 -B -m unittest discover -s tests/media -p 'test_*.py'
python3 -B -m unittest discover -s tests/capacity -p 'test_*.py'
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm -r test
mvn -B -f api-java/pom.xml -Dtest=DiscoverRankingTest,RankedWindowsTest,HealthControllerTest,PeopleDirectoryTest,StorageServiceTest,ConsentTests,AuthTests test
```

The last line is a focused backend sample. The Redis renewal case requires `REDIS_URL` for a test-only instance. To verify the backend with its full coverage gate use the existing quality job and its fixtures. A standalone startup test command does not reproduce that job.

## Dependency and package checks

Run from the root after the frozen workspace install and Maven verification. The pinned pnpm and Maven dependencies must be available locally.

```sh
python3 -B -m unittest discover -s tests/qa -p 'test_package_inputs.py'
python3 -B tests/qa/check_api_rebuild.py --tested-jar api-java/target/*.jar
```

- [TC-QAQ-005-B](cases/service-quality.md) runs the real pinned pnpm offline using temporary registry metadata and a child process clock. Check 10,079 minutes, one millisecond before seven days, exactly seven days, the exact `node-forge@1.5.0` exception, adjacent versions, the retired minimatch exception and a publisher trust downgrade. The exception for `node-forge@1.5.0` covers the two Trivy findings in 1.4.4. Remove the exception and update the age tests when the release reaches seven days on 3 January 2027 at 18:29:26 UTC. The synthetic packages are never installed. Separate frozen checks copy the real manifests, lock and patches, then alter the copies. Verify patch hashes and check that the three installed packages contain the patched hunks. When the resolver changes, review the fixture format and repeat both positive and negative checks.
- [TC-QAQ-005-P01](cases/engineering.md) compares the tested JAR with a clean offline rebuild. Keep the source commit, build input and dependency manifest hashes and both artifact digests. Stop on any difference. CI exports the tested digest only after an exact match. Each API image job verifies that digest before building and again inside the image. See [CI scope and visibility](#ci-scope-and-visibility) for the source of the JAR. Every comparison must also match the original media and internal event Protobuf files in `BOOT-INF/classes`. To exercise the cached generator, run `python3 -B tests/qa/check_api_rebuild.py` without a JAR argument. It compares two fresh builds and repackages the second with its class directory and JAR set aside. Only the temporary workspace is modified. Both modes use a shared Maven cache. Independent builders, signing identities, licence review, provenance and target-platform checks remain separate release requirements.

## Local push validation

Use Python 3.10+, Git with hook support, Gitleaks, jq, Node 24 with Corepack, JDK 21, Maven and a local Unix-socket Docker engine. Run `make install-hooks` once per clone. The [installer](../../scripts/install-pre-push.sh) preserves other hooks and refuses a conflicting pre-push hook or custom hooks directory. It installs a small dispatcher. Keep the validation scripts on branches you push. To uninstall, remove only the installed dispatcher after comparing it to [the tracked file](../../scripts/git-hooks/pre-push).

Start from a clean, complete checkout. Prepare dependencies using a frozen pnpm install and warm the local Maven cache for the API build. Docker can pull missing pinned public images. Run `make validate-push` to rehearse the full suite on the checked-out commit. During a push, the [hook](../../scripts/pre_push.py) also checks the outbound revisions, including intermediate commits, with redacted Gitleaks output. A mismatched tip, dirty checkout, missing tool or failed check stops the push. Push distinct commits separately. Deletions alone have no new code to validate.

The [validator](../../scripts/validate-push.sh) checks traceability, the privacy register and the QA, media and capacity suites. For code, it runs offline frozen installation, lint, type checks and workspace tests in a temporary archive of the commit. It uses the same [fresh database, Redis, storage and broker fixtures](../../scripts/with-workspace-fixtures.sh) as CI and compares the API package with a clean rebuild. If a dependency is missing, refresh the relevant local cache and rerun. Local hooks can be bypassed, so keep the hosted checks required for merging.

## CI scope and visibility

The same validation rules apply to public and private runs of `gidhin1/illamhelp`. Forks and pull requests from forks are excluded. Feature branch pushes have no standalone hosted run. A same-repository PR receives one run per update. Newer commits cancel superseded runs for that PR. Pushes to `main` validate the integrated result independently. **Actions → CI → Run workflow** runs the full suite without publishing by default. There is no scheduled compute. Use **CI required** as the stable branch rule when configuring required checks. Set the GitHub Actions paid spending limit to zero in the owner's billing settings. A workflow cannot enforce an account budget.

| Repository visibility | Source of the API JAR for image checks | QA evidence and publication |
| --- | --- | --- |
| Public | Each selected API image job rebuilds from the checked-out commit with Temurin 21 and Maven. Its JAR must match the tested digest. | No QA summary or API package uploads. No registry publication. Keep detailed evidence in the private local workspace. |
| Private | The quality job checks the staged copy against the tested digest and shares it within the run for one day. | The sanitized QA summary is retained for seven days when workspace tests run. Only an explicit release from private `main` may publish to verified private packages. |

Before making the repository public, review existing Actions logs and unexpired artifacts for sensitive information. Upload guards affect future runs. Keep private material out of logs in either mode.

The [scope selector](../../scripts/ci_scope.py) compares the checked-out result with its actual base, including both sides of renames. It never accepts a commit label as proof that a hook ran. Security scans, Helm and QA checks remain mandatory. Maven verification already compiles the API from a clean checkout. Only private runs repeat the shared journeys to create a sanitized report.

| Change | Hosted verification |
|---|---|
| Allowlisted documents alone | QA and security checks. The Java contract fixture `docs/qa/interface-shapes.md` requires full checks. |
| Client-only pull request | Frozen install, lint, types, client tests with disposable Redis, production member build and cache isolation. Skip duplicate backend fixtures, JAR verification and backend rehearsals. Private evidence contains only observed client cases. |
| Backend or mixed pull request, integrated code on main, manual run | Full workspace fixtures, Maven verification, clean rebuild, profile recovery, overload and cache checks. The pre-push hook continues to run the full fixture suite for all code. |

Member and staff web changes select their own images. Shared client sources select both. Mobile sources, mobile tests, the listed language checks and the catalogue unit test have no container. Changes to the catalogue generator itself require full checks. Client matrices without an API package start alongside tests. An API matrix waits for a tested JAR. Java, database and protocol changes require all three API images. Mixed changes take the union. Unknown inputs, missing bases, package manifests, workflow changes and manual runs select all five images. The final check requires the chosen matrix to pass and the unused matrix to stay skipped.

The [eleven infrastructure scans](../../scripts/scan-infra-images.sh) share a single runner. Ten use registry digests. For OpenSearch, [build the deployed recipe](../../scripts/build-search-image.sh) with `--scan` and require the resulting AMD64 image from the local Docker daemon. Build failures block the run and the scanner still attempts the other images. A failing scan blocks dependent jobs. Verification runs cannot publish images. See [private releases](../../infra/kubernetes.md). Local `make ci-local` uses act with a simulated PR and no diff base, so it selects full checks. If a public action download requires authentication, supply only a dedicated read-only `ACT_GITHUB_TOKEN`. The local runner no longer reads your GitHub CLI token.

### Image inventory and release checks

Run the [workflow tests](../../tests/qa/test_ci_scope.py) and [image evidence tests](../../tests/qa/test_image_evidence.py) from the repository root.

```sh
python3 -B -m unittest discover -s tests/qa -p 'test_ci_scope.py'
python3 -B -m unittest discover -s tests/qa -p 'test_image_evidence.py'
bash scripts/scan-infra-images.sh
```

The routine infrastructure scan checks all eleven AMD64 pins, including the optional Mailpit service. A single [temporary exception](../../infra/trivy-image-exceptions.txt) applies only to its recorded PostgreSQL digest. Routine source dependency and app image checks block fixable high and critical findings. Routine infrastructure checks block fixable critical findings outside that exception.

For a pin change, scan the old and proposed digests using the same local Trivy database. Run `trivy image --platform linux/amd64 --scanners vuln --severity HIGH,CRITICAL --ignorefile /dev/null --ignore-unfixed=false --format json --output "$private_report" "$image"` and repeat for `linux/arm64` with a separate private output file. Confirm the reported platform. Compare package name, advisory and severity with multiplicity. Record new findings separately from resolved findings. Run the affected service tests before accepting a reduced count.

To rehearse publication controls without writing to a registry, run both checks below separately in a clean checkout. Each must succeed for eligibility. A nonzero exit is expected while blocking findings or exceptions remain.

```sh
SCAN_PUBLISH=true bash scripts/scan-infra-images.sh
GITHUB_SHA=$(git rev-parse HEAD) python3 -B scripts/check_release_exceptions.py
```

Publication scans include unfixed high and critical findings. The policy check rejects a missing or edited policy file and any active, expired or unrecognized entries. An empty file or comments alone are allowed when they match the commit. Review detailed findings in restricted storage. The console distinguishes scanner failures from blocking findings.

The [image workflow](../../.github/workflows/images.yml) captures the Docker ID after building, scans for vulnerabilities and separately creates a CycloneDX software bill of materials for each selected image. The [record and verification steps](../../scripts/image_evidence.py) compare the local ID, checked-out revision, source labels, Trivy version, component data, selected build inputs and tested API digest where applicable. Verification recomputes the record using the separate digest from the producing step. Publishing tags the verified ID. The raw reports remain on the runner and are never uploaded by this workflow. The shared checks gate every image. A failed app image scan stops that upload but other matrix jobs can finish.

For a local rehearsal keep the two steps’ files under a private directory outside the image build context, with a separate copy of the expected digest. Compare the component list with bundled JavaScript, model files, native binaries and licences before sign-off. A local record cannot prove the registry manifest identity or signer. Retain independently verified signed provenance and the previous rollback digest before any promotion.

## Integration and delivery

Private CI uses an explicit shared journey run with retries disabled and adds Surefire XML for runs that test Java. Follow the [workspace guide](workspace.md) for local history, interpretation and publication. Tests that lack a unique case ID contribute runner counts only. Native and browser reports require a separate run on the specified platform.

Use the [CI workflow](../../.github/workflows/ci.yml) as the exact runnable source for ephemeral container images, invocation order and required environment. Use sized and isolated runners with disposable volumes. Do not aim CI fixture scripts at any persistent database. [Storage](../../scripts/with-media-storage-fixture.sh) and [outbox fixtures](../../scripts/with-outbox-fixtures.sh) provision separate resources around workspace verification. The latter uses the dedicated PostgreSQL test container and real broker and search processes.

| Current job | Evidence | Review before promotion |
|---|---|---|
| quality | Frozen install, catalogue and three Python suites. Code adds lint, type checks, client tests, Redis and member cache isolation. Full runs also cover Maven verification, offline rebuild, PostgreSQL, storage, broker, profile rotation and API overload | Inspect all conditional skips, including missing environment variables. [JaCoCo](../../api-java/pom.xml) thresholds apply to the configured bundle and exclusions. A pass at 80% lines and 50% branches leaves individual critical paths to verify. |
| gitleaks, trivy, trivy-images, semgrep | History, filesystem, pinned images and static analysis | Reconcile severity, ignored unfixed findings, [image exceptions](../../infra/trivy-image-exceptions.txt) and project rules. Require disposition and independent review of launch blockers. |
| helm | Chart lint and rendering, workload routes and credential projection, alternate dependencies, budgets and rejected over-allocation | Verify actual promoted origins, TLS, ingress, security, probes, rollback and resource counts in the identified environment. |
| client-images, app-images, release | Member and staff images can build alongside client tests. Matrices that include the API wait for verification. Selected images receive scans and applicable offline model checks. Publication requires a manual private release. | Check that the JAR in all three API images matches the SHA-256 from the quality job. Record each image digest. Confirm speech assets and the 15-second AMD64 smoke constraint independently from quality and full video duration. |

The quality job runs the catalogue checker and its integrity tests. The jobs have separate scope from full Playwright sweeps, signed phone validation and human qualification. Do not mark those passed from a green workflow. Preserve existing [deployment definitions](../../charts/) and promotion controls.

The [action pin tests](../../tests/qa/test_workflow_pins.py) check direct, block-style `uses` entries in the workflow files. They catch references to branches, tags, shortened commits and container tags without digests. Review each upstream commit, its declared runtime, nested actions and workflow permissions separately. This local check covers only the input references in TC-STD-007-A. Release signatures, provenance, inventory, promotion and rollback need independent evidence.

## Browser, RPC and device runs

On the designated test environment follow [Playwright instructions](../../tests/playwright/README.md). Explicitly set the test origins and verify which servers will be reused. Inspect the selected base URL and temporary staff setup before any suite creates records. Keep secrets and traces protected. Do not automate the host keyboard.

```sh
make ui-install
PW_HEADLESS=true make ui-test-web
PW_HEADLESS=true make ui-test-admin
PW_HEADLESS=true make ui-test-mobile
corepack pnpm --filter @illamhelp/web build
corepack pnpm --filter @illamhelp/admin build
corepack pnpm exec playwright install chromium webkit firefox
PW_MIGRATION_AUTH=true PW_MIGRATION_ADMIN=true bash scripts/run-with-e2e-admin-env.sh corepack pnpm run test:ui:migration
```

The [populated list suite](../../tests/playwright/web/list-journeys.spec.ts) skips without its dedicated test member and peer. Follow the [P10 fixture procedure](../SCALING.md#rehearsals) and install WebKit before running its compact browser cases. The live expiry and partial-search variants need separate runs.

For the last command, use an isolated local API and Keycloak realm. The [browser configuration](../../tests/playwright/playwright.migration.config.ts) starts only the two built Next.js servers. Include `http://127.0.0.1:3200` and `http://127.0.0.1:3203` in the test API’s allowed origins before starting it. The [staff fixture wrapper](../../scripts/run-with-e2e-admin-env.sh) creates a temporary account, loads its username, password and authenticator secret from the local environment file, and runs cleanup on exit. Confirm cleanup succeeded. The [review-row checks](../../tests/playwright/migration/web-audit-regressions.spec.ts) also need at least one pending upload and one pending verification. Prepare both through the member UI. Verify test counts per project and distinguish authenticated skips.

### Contact history and recent jobs

Use the disposable integration fixtures for [DashboardContactHttpTest](../../api-java/src/test/java/com/illamhelp/api/DashboardContactHttpTest.java), ConsentCommandHttpTest, MediaLifecycleIntegrationTest, JobListsHttpTest and DiscoverCandidatesHttpTest. Run the PostgreSQL search contract against the same fresh schema. The shared recent-jobs tests check filter semantics without accessing device location. The [mobile renewal test](../../mobile/src/contact-refresh.test.ts) delays an old contact response while a new session replaces the picker. [StaffAuditHttpTest](../../api-java/src/test/java/com/illamhelp/api/StaffAuditHttpTest.java) checks that only an existing member profile can receive a badge and that failed updates leave no success audit. For member journeys, start the isolated services described below.

```sh
corepack pnpm exec playwright test -c tests/playwright/playwright.web.config.ts tests/playwright/web/full-flow.spec.ts --grep 'TC-CON-006-A|TC-PRF-003-A' --retries=0 --trace off
corepack pnpm exec playwright test -c tests/playwright/playwright.mobile.config.ts tests/playwright/mobile/mobile-full-flow.spec.ts --grep 'TC-CON-006-A|TC-PRF-003-A' --retries=0 --trace off
```

The mobile target uses Expo Web. Repeat TC-PRF-003-A and TC-DSC-003-B on signed phones for device evidence.

### Applicant and telemetry fixtures

For TC-APP-008-A and TC-APP-008-B, [BookingVerificationHttpTest](../../api-java/src/test/java/com/illamhelp/api/jobs/BookingVerificationHttpTest.java) uses a fresh PostgreSQL database. It waits for an actual blocked transaction in each race. Run this from the project root with the local fixture images and Maven cache available.

```sh
bash scripts/with-workspace-fixtures.sh mvn -o -ntp -B -f api-java/pom.xml \
  -Dtest=BookingVerificationHttpTest,ApiBoundaryHttpTest,JobListPageTest,JobsTests,ProfileTests,StaffAuditHttpTest test
```

Check both orders of assignment or Start against withdrawal and the waiting Start receipt against approval. Confirm that current badge changes reach self and public profiles independently of request history. Hold completion, payment acknowledgements and closure, then use staff approval to resume the same job without advancing it. Only the worker receives verification instructions. Preserve reporting and cancellation within the existing booking rules. Check that the worker’s list offers only the detail view until reapproval.

Run `BookingVerificationHttpTest`, `ApplicantRosterHttpTest`, `JobDetailHttpTest`, `MemberCommandHttpTest`, `NotificationTests`, `ConsentCommandHttpTest` and `AccessRevocationHttpTest` with the contract fixtures. Include `StaffPagingHttpTest`, `MediaModerationServiceTest` and `MediaLifecycleIntegrationTest` for [producer coverage](../brd/alert-delivery.md). Use the isolated local environment for the following UI-only journeys. They create disposable members and records through the app. The mobile suite exercises Expo Web. Keep real Android and iPhone runs separate.

```sh
corepack pnpm exec playwright test -c tests/playwright/playwright.web.config.ts tests/playwright/web/full-flow.spec.ts --grep 'TC-APP-006-A|TC-APP-007-A|TC-BKG-008-A|TC-ALT-006-A|TC-CON-003-A' --retries=0 --trace off
corepack pnpm exec playwright test -c tests/playwright/playwright.mobile.config.ts tests/playwright/mobile/mobile-full-flow.spec.ts --grep 'TC-APP-006-A|TC-APP-007-A|TC-BKG-008-A|TC-ALT-006-A|TC-CON-003-A' --retries=0 --trace off
```

Use a fresh local database named `illamhelp_applicants_local` with the current Flyway schema, its own local identity realm and the project’s API configuration. Use a loopback-only PostgreSQL container with the `postgres` role. Set the API’s allowed origins to the test web and Expo URLs. Never point the fixture at a shared account database. The [seed helper](../../tests/fixtures/applicant_review.py) requires an empty users table, registers two posters through the local API and seeds 101 tied submissions for each job. Keep the generated account file private. Use cleared Government ID evidence for assignment. Each platform also has a paused assignment for TC-APP-008-A. To exercise resubmission and Start, provide `E2E_ADMIN_USERNAME` and the isolated staff MFA fixture. Set `PW_ADMIN_BASE_URL` for the same API and allow the member web, Expo and staff origins. Run private media screening and the admin media proxy against the disposable storage. Leave trace and video off. A skipped staff or media journey is not qualification evidence.

```sh
umask 077
mkdir -p reports/qa/private
python3 -B tests/fixtures/applicant_review.py --api-port 4180 \
  --postgres-container illamhelp-app003-qa --account-file reports/qa/private/applicants.json
```

Supply the four `PW_APPLICANT_*` fields from the file’s `web` or `mobile` entry to the matching process without printing them. Point the web client and Expo at the same fixture API. Set `PW_WEB_BASE_URL`, `PW_API_BASE_ORIGIN`, `PW_MOBILE_BASE_URL` and `PW_MOBILE_API_BASE_ORIGIN` to those local servers. Use a fresh browser choice with `PW_E2E_ANALYTICS_CONSENT` unset. For the local web build use `NEXT_PUBLIC_GA4_MEASUREMENT_ID=G-PLAYWRIGHT` and leave GTM unset. This sink loads no external tag. The standard web config also starts the admin server. The local focused run used the same specs with just the isolated servers and private JSON reports.

```sh
export PW_REUSE_EXISTING_SERVERS=true PW_HEADLESS=true PW_VIDEO=off
corepack pnpm exec playwright test -c tests/playwright/playwright.web.config.ts tests/playwright/web/applicant-review.spec.ts --retries=0 --trace off
corepack pnpm exec playwright test -c tests/playwright/playwright.mobile.config.ts tests/playwright/mobile/applicant-review.spec.ts --retries=0 --trace off
```

Each [web](../../tests/playwright/web/applicant-review.spec.ts) or [Expo](../../tests/playwright/mobile/applicant-review.spec.ts) run assigns its job on the last visit. Prepare another empty fixture for a repeat. Never point both at the same owner. The [API regression](../../api-java/src/test/java/com/illamhelp/api/jobs/ApplicantRosterHttpTest.java) separately covers concurrent Apply, authorization, later arrivals and cursor invalidation.

### Consent recovery and verification

Use a fresh issuer and database with the isolated loopback services above. Set the web, Expo and API hosts to `127.0.0.1` and configure the web build with only the local `G-PLAYWRIGHT` sink. Leave `NEXT_PUBLIC_GTM_ID` and the automatic consent override unset. The [web checks](../../tests/playwright/web/analytics.spec.ts) use two disposable members for replacement and a third for deletion. Without disposable sign-up, provide both pairs of test credentials (`PW_APPLICANT_*` and `PW_SECOND_*`) for replacement. The deletion test requires disposable sign-up. Keep captures off and failure logs private.

```sh
export PW_HEADLESS=true PW_VIDEO=off PW_ANALYTICS_SANDBOX=true PW_DISPOSABLE_SIGNUP=true
export NEXT_PUBLIC_GA4_MEASUREMENT_ID=G-PLAYWRIGHT
unset NEXT_PUBLIC_GTM_ID PW_E2E_ANALYTICS_CONSENT NEXT_PUBLIC_E2E_ANALYTICS_CONSENT
corepack pnpm exec playwright test -c tests/playwright/playwright.web.config.ts \
  tests/playwright/web/analytics.spec.ts --retries=0 --trace off \
  -g 'TC-ANA-005|TC-DAT-005-A|TC-ANA-003-A|rejecting analytics|first-visit consent'
corepack pnpm exec playwright test -c tests/playwright/playwright.mobile.config.ts \
  tests/playwright/mobile/analytics-recovery.spec.ts --retries=0 --trace off
bash scripts/with-workspace-fixtures.sh mvn -o -f api-java/pom.xml \
  -Dtest=StaffAuditHttpTest,AdmissionHttpTest test
```

Repeat the five signed-out web cases on compact WebKit. For [Expo Web](../../tests/playwright/mobile/analytics-recovery.spec.ts), verify cross-tab removal with a synthetic bridge and retry a blocked refusal at 320 CSS pixels in both themes. On a [signed simulator build](../../mobile/README.md#iphone-keychain-access), reopen the app with an existing preference and verify the receipt is unchanged. Simulate an unavailable Keychain, retry with and without a marker and race a delayed read against a fresh refusal. No grant may escape while the marker is unknown, present or still readable after deletion. Repeat file write, deletion and secure marker failures on signed devices. A restart with all writes blocked can restore an old grant. Record the warning and whether retrying persists the refusal.

The [verification probe](../../api-java/src/test/java/com/illamhelp/api/VerificationHttpProbe.java) observes instrumented Spring HTTP clients. Require exactly one stalled positive control and no additional attempts. Compare the transaction effects on rollback, two overlapping approvals and replay. Record the overlap time separately from the approved load and latency gates. Before enabling a collector, repeat with independent outbound capture, recipient approval and real retention and withdrawal checks.

The optional web build setting `NEXT_PUBLIC_ANALYTICS_CAMPAIGNS` defaults to empty. Only exact comma-separated `source/medium/campaign` triples are accepted, with 1–40 lowercase ASCII letters, digits, underscores or hyphens per part. Synthetic tests use `qa/e2e/launch`. Keep real collection disabled pending approval. The separate live check requires an approved test property and `qa/e2e/analytics_accept`. No account analytics key or server conversion secret is required.

### Additional checks

Use [Bruno](../../bruno/README.md) with `make bruno-e2e` only against the approved local test service. Verify the selected tags and fixture path. The [verification helper](../../scripts/create-bruno-verification-media.mjs) requests a ticket and completes the upload through gRPC on localhost port 9090. It sends the synthetic PNG directly to object storage with a signed PUT. The helper polls for a private screening result before the verification scenario proceeds. It stops on an unsafe result.

Use the [mobile build guide](../../mobile/README.md) to build release artifacts using the current Expo and native process. Record Android AAB and installed APK identities, associated certificate, native library alignment, distribution track and emulator or hardware settings. For iPhone record archive, provisioning, entitlements, TestFlight or internal installation and device identity as an alias. Repeat actual sign-in, network and file flows on each platform. A simulator, the Expo Web runner and desktop WebKit are distinct test environments.
