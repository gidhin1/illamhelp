# Automation inventory and test commands

[Master plan](../../TEST_PLAN.md) · [Fixture guardrails](fixtures.md) · [Execution](execution.md) · [Dated local results](local-results.md)

## Current automation

Test files are entry points. Review their assertions, selected projects, environment and skips. Only the exact case names linked in the [matrix](traceability.csv) represent explicit links to the new executable client checks. Blank automation cells mean mapping to a particular assertion remains unverified. They do not imply absence of existing coverage.

| Capability | Existing evidence to run or extend | Additional proof required |
|---|---|---|
| Identity, accounts and role scope | [Auth](../../api-java/src/test/java/com/illamhelp/api/auth/AuthTests.java), [onboarding](../../api-java/src/test/java/com/illamhelp/api/auth/MemberOnboardingTest.java), [access](../../api-java/src/test/java/com/illamhelp/api/AccessRevocationHttpTest.java), [Redis renewal](../../web/src/lib/server/session-renewal.test.ts), [hosted mobile](../../mobile/src/hosted-auth.test.ts) | Real issuer, secure callback, password reset inbox, link and unlink, staff MFA, role revocation and loss of access across devices |
| Exit and storage | [Deletion checkpoints](../../api-java/src/test/java/com/illamhelp/api/auth/DeletionCheckpointIntegrationTest.java), [cleanup](../../api-java/src/test/java/com/illamhelp/api/auth/AccountDeletionCleanupTest.java), [direct upload](../../api-java/src/test/java/com/illamhelp/api/storage/DirectUploadContractTest.java) | Hosted dependencies, linked accounts, all versions, legal holds, restored backup and participant history |
| Consent and privacy | [Consent](../../api-java/src/test/java/com/illamhelp/api/consent/ConsentTests.java), [staff audit](../../api-java/src/test/java/com/illamhelp/api/StaffAuditHttpTest.java), [analytics](../../tests/playwright/web/analytics.spec.ts), [server publisher](../../api-java/src/test/java/com/illamhelp/api/analytics/AnalyticsEventPublisherTest.java) | Refusal, concurrent block, server choice enforcement, cross-device telemetry revocation and actual restricted response fields |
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

## Integration and delivery

The private same-repository quality job also collects Surefire XML and an explicit, no-retry shared journey run into a sanitized seven-day QA artifact. Follow the [workspace guide](workspace.md) for local history, interpretation and publication. Tests that lack a unique case ID contribute runner counts only. Native and browser reports require a separate run on the specified platform.

Use the [CI workflow](../../.github/workflows/ci.yml) as the exact runnable source for ephemeral container images, invocation order and required environment. Use sized and isolated runners with disposable volumes. Do not aim CI fixture scripts at any persistent database. [Storage](../../scripts/with-media-storage-fixture.sh) and [outbox fixtures](../../scripts/with-outbox-fixtures.sh) provision separate resources around workspace verification. The latter uses the dedicated PostgreSQL test container and real broker and search processes.

| Current job | Evidence | Review before promotion |
|---|---|---|
| quality | Frozen pnpm install, lint, typecheck, catalogue validation, three Python suites, PostgreSQL search and concurrency, Redis, workspace and Maven verify with storage and broker fixtures, API overload and member cache rehearsals | Inspect all conditional skips, including missing environment variables. [JaCoCo](../../api-java/pom.xml) thresholds apply to the configured bundle and exclusions. A pass at 80% lines and 50% branches leaves individual critical paths to verify. |
| gitleaks, trivy, trivy-images, semgrep | History, filesystem, pinned images and static analysis | Reconcile severity, ignored unfixed findings, [image exceptions](../../infra/trivy-image-exceptions.txt) and project rules. Require disposition and independent review of launch blockers. |
| build, helm | Java compile, chart lint and rendering, alternate dependencies, budgets and rejected over-allocation | Verify actual promoted origins, TLS, ingress, security, probes, rollback and resource counts in the identified environment. |
| app-images | API, speech, visual, member and staff images, offline model checks, image scan and push-event publication | Check that the JAR in all three API images matches the SHA-256 from the quality job. Record each image digest. Confirm speech assets and the 15-second AMD64 smoke constraint independently from quality and full video duration. |

The quality job runs the catalogue checker and its integrity tests. The jobs have separate scope from full Playwright sweeps, signed phone validation and human qualification. Do not mark those passed from a green workflow. Preserve existing [deployment definitions](../../charts/) and promotion controls.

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

Use [Bruno](../../bruno/README.md) with `make bruno-e2e` only against the approved local test service. Verify the selected tags and fixture path. The [verification helper](../../scripts/create-bruno-verification-media.mjs) requests a ticket and completes the upload through gRPC on localhost port 9090. It sends the synthetic PNG directly to object storage with a signed PUT. This check covers private upload only.

Use the [mobile build guide](../../mobile/README.md) to build release artifacts using the current Expo and native process. Record Android AAB and installed APK identities, associated certificate, native library alignment, distribution track and emulator or hardware settings. For iPhone record archive, provisioning, entitlements, TestFlight or internal installation and device identity as an alias. Repeat actual sign-in, network and file flows on each platform. A simulator, the Expo Web runner and desktop WebKit are distinct test environments.
