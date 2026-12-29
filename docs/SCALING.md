# IllamHelp scaling and recovery

**Launch capacity is unknown.** The [local workload](#p16-mixed-member-workload) completed four mixed journeys per second for one minute with one API pod available. It never reached saturation. No launch forecast, independently graded rankings, hosted failure envelope, timed restore or approved cost basis is recorded. Millions of users, millions of requests per second and billions of historical jobs are separate planning inputs.

Follow the [pre-production rules](../AGENTS.md). Maintain one current contract across API, web, admin, Android and iPhone. Use the [fresh schema](../infra/db/migrations/V0001__baseline.sql), existing [Compose, kind and Helm process](../infra/kubernetes.md) and [GitHub Actions](../.github/workflows/ci.yml). Only use new isolated fixtures for failures and load. Never clear an existing database to run a test.

[Architecture](ARCHITECTURE.md) · [Service objectives and reliability](brd/service-quality.md) · [Acceptance gates](brd/acceptance.md) · [Test plan](../TEST_PLAN.md)

## Open qualification work

Record each applicable ID, accountable reviewer, date, build, configuration, environment, seed, sample size, raw measurements and decision in the [test evidence](qa/execution.md). Prior local results below describe the 29–30 November 2026 fixtures. Repeat the relevant checks against the release candidate. Backend signs correctness, Platform signs capacity and recovery, Product signs demand and outcomes. QA verifies reproducibility. Record unresolved owner decisions as blockers.

| Work and owners | What closes the work |
|---|---|
| P01 · Product and Platform | **P01.1** Approve launch markets, growth and peak demand by journey, including geographic skew, active inventory fraction and bytes. Size a Pune search rush separately from a single popular job attracting many applications. **P01.2** Confirm hard filters, coarse location and name disclosure by stage, eligibility changes on subsequent reads and who resolves disputes. Retain the block and application rules below. **P01.3** Sign off measurement consent, outcomes, latency, freshness, error budgets, recovery objectives, test spend cap and owners for outstanding estimates. |
| P02 · QA and Backend | **P02.1** [Synthetic access and older-job cases](../tests/postgres/job_search_contract.py) exist. **P02.2** Trace open, search, continuation, detail, Apply, invite and block on all member surfaces. Include staff queue and contact workflows. **P02.3** Publish the complete warm and cold baseline, dependency failures and cost per action using the worksheet below. |
| P07.3 · Search and Product | Run the independent [ranking comparison](#discovery-qualification) with P01 cohorts. Keep unqualified orders out of general use. |
| P14.3 · Platform and API | With P01–02 inputs, verify the actual edge, served client origins, cache isolation, rolling deployment, dependency delays, worker shutdown and alert delivery to a named responder at forecast load. See [overload checks](#p14-interactive-overload). |
| P16 · Performance, Platform and QA | **P16.1** Local seeded driver available. **P16.2** Run the [hosted protocol](#capacity-decision) through the deployed service. **P16.3** Publish post-load exhaustive recall, first limiting resource, sustainable rate with one replica down and independently priced monthly and unit costs. |
| P17 · Platform, Database and Privacy | After P12–15, **P17.1** restore each store in isolation, **P17.2** verify fresh provisioning and recovery of current artifacts through deployed access checks, **P17.3** time loss, recovery, reconciliation and rollback. Deliver the tested operator runbook. |
| P18 · Product, Backend and Operations | After P16–17 and launch authorization, **P18.1** preregister the experiment, **P18.2** run independently reversible Jobs and People trials, **P18.3** record expand, hold or roll back per surface after outcomes mature. |
| P19 · Architecture, Search and Data | Conditional on P16 and relevant P18 measurements. **P19.1** compare retrieval or ranking changes, **P19.2** isolate read and write ceilings, **P19.3** adopt or defer each option with measured benefits, privacy, operations, cost and rollback evidence. |

## Capacity decision

Apply the [product targets](PROJECT_SCOPE.md#targets-and-boundaries) and [NFR-001–010](brd/service-quality.md#service-objectives-and-workload). Resolve overlaps by route before sign-off. Report each applicable target until then.

- Product targets are 99.9% API availability, core p95 below 300 ms, search p95 below 500 ms, mid-range mobile cold start below 3 s and standard upload confirmation to moderation decision p95 below 30 minutes.
- Proposed forecast-peak targets are monthly availability by member read and write class, read p95 below 300 ms, durable write p95 below 500 ms, discovery page p95 ≤300 ms and p99 ≤750 ms, posting to discoverable p95 ≤30 s. Set separate deadlines for sign-in and recovery, first usable card, media transfer and playback, urgent reviews, verification, appeals, queue delay and deletion.
- **Stop** on unauthorized disclosure, duplicate assignment, lost acknowledged mutation, premature publication or reappearance of erased data. Stop at agreed spend and load ceilings. A growing backlog fails sustained qualification.

### Measurement worksheet

1. Count users, live sessions, edge and origin requests, page starts and continuations, commands, durable commits, deliveries and bytes separately. Count retry cost once per attempt and success once per business outcome. Split media into ticket, transfer, completion and decision.
2. For 1, 10 and 25 cards capture client render, HTTP/RPC calls, SQL calls, payloads, examined versus authorized rows and per-source timing. Repeat at 10× inventory holding the selected area constant. Collect `EXPLAIN (ANALYZE, BUFFERS)` on fixtures for common and rare terms, profile and consent reads, notifications, dashboard, applicant counts and moderation queues. Record sort memory, locks, WAL, indexes, vacuum and write amplification. Measure user-visible p75 and time to first usable card under representative Indian cellular conditions.
3. For each resource divide total usage including retries and failures by successful actions. Sum arrival rate × resource per success across the mix. Compare connection-seconds, CPU-seconds, WAL, storage, identity calls and scanner-seconds against budgets after operating and failover reserves. Worker demand is arrival rate × mean processing time. Estimate drain time as `backlog / (sustainable service rate − incoming rate)`. If the denominator is zero or negative, reduce intake or increase capacity.
4. Price per 1,000 successful journeys and pages, monthly spend, uploaded video minute and processed video minute separately. Include failed work, identity, egress, stored versions, backups, monitoring, moderation and support labour. Report a missing denominator as unavailable.

### Hosted protocol

Use an isolated deployment with production-like resources and independent open-loop HTTP, gRPC-Web, identity and object traffic. Record build, machine limits, distributions and raw histograms. Verify spare generator and network capacity. Vary history, active fraction, district and account concentration, high-degree graphs, one hot assignment, launch login bursts, reconnects, concurrent reviews and video backlog.

Proposed run order is 15 minutes warm, 25% load steps held at least 15 minutes each, two hours at candidate load and a separate cold start. Include a 2× forecast burst and remove one serving replica at forecast peak. Repeat three times from documented seeds, reporting median and worst. Extend through cache and token expiry, maintenance and the longest relevant retention cycle. Change one resource at a time.

For every plateau record offered, admitted, completed, successful, rejected, timed-out, dropped and unfinished work, dispatch lag, error classes and p50/p95/p99 from scheduled arrival by journey. Capture dependency demand, working sets, pool waits, queue depth, oldest age and drain time. Compare committed actor and target, notices, audits and exhaustive eligible results after load. Admit only within the highest repeatable rate meeting budgets with stable queues, reserve and one serving replica unavailable. Lower admission or retest if demand exceeds that rate.

## Discovery qualification

Use [marketplace rules](brd/marketplace.md) and [case designs](qa/cases/marketplace.md) for exact filters, state transitions and client variants. PostgreSQL remains authoritative. Search hints, counts, caches, events and alerts cannot grant access or choose a winner.

| Scope and owner | Operating contract and local evidence |
|---|---|
| P03 · Backend and QA | People indexes use public handle, first name, locality and offered services. Posting a job never makes its owner a provider. [Concurrent edits](../tests/postgres/people_concurrency.py) on 25,000 profiles and restricted jobs preserved both edit orders with zero private locality matches. |
| P04–P05 · Backend and clients | [Direct detail](../api-java/src/test/java/com/illamhelp/api/jobs/JobDetailHttpTest.java) resolved the target behind 101 newer unsuitable jobs. Blocked, unknown and malformed reads shared a neutral response. [Personal lists](../api-java/src/test/java/com/illamhelp/api/jobs/JobListsHttpTest.java) use 25 rows by default, maximum 50. Bulk counts distinguish unavailable from zero. Hidden jobs retain only the applicant’s own history. At 1,000 and 100,000 jobs, warm median [point lookup](../tests/postgres/profile_job_detail.py) was 0.051 and 0.086 ms, [scoped SQL](../tests/postgres/profile_job_inventory.py) 0.171 and 0.117 ms on the final fixture. Single-connection timings exclude client and session work. |
| P06 · Search and Data | [Discover](../api-java/src/main/java/com/illamhelp/api/jobs/DiscoverCandidates.java) returns 20 by default, maximum 50. Each round admits up to 150 trade, 100 keyword, 75 recent and 75 connection hits. One refill gives at most 800 before deduplication. With coordinates reserve 50 trade hits per radius third. Probe up to three jobs per recent contact across 25 contacts. Omitted trade can draw on four profile preferences. Radius filtering and ranking use the public area centre. Exclude jobs without a recognized area from geographic results. Four simultaneous searches per process by default, 250 ms per statement and one second to start sources. Recheck authority separately. A healthy Recommended search using only recent matches can end at 150 eligible results after two rounds of 75, without a retry warning. On source failure or a capped refill depleted by lost access, mark the remaining verified results partial and suppress any unsafe Newest cursor. Return retryable 503 if none remain. |
| P07 · Search and Product | Newest defaults to time and descending ID. [Recommended](../api-java/src/main/java/com/illamhelp/api/jobs/DiscoverRanking.java) orders exact, lexical then corrected matches, weighting match, proximity and freshness 50/30/20 within tiers. Omit unused signals and renormalize. Half-lives are 10 km and 48 hours. Prefer an alternative poster within 0.05 in the same tier after two results in the first ten. [Pune](../api-java/src/test/java/com/illamhelp/api/jobs/DiscoverRankingHttpTest.java) used one public centre for both jobs. Both orders returned the newer posting first despite its greater private distance. Neither returned restricted or out-of-radius jobs. |
| P08 · Search, Product and Backend | [People](../api-java/src/main/java/com/illamhelp/api/connections/PeopleDirectory.java) prioritizes exact eligible handles. Workers use up to 120 exact and 60 related service candidates, or 120 area matches, 65/35 service/locality fit and UTC-day tie rotation. No prior work required. Pending, connected and recently declined pairs leave suggestions, with 30-day suppression for declines. Three incoming invitations remained actionable behind 105 outgoing. All 114 relationships paged once. Warm SQL for 21 rows took 5.2 ms workers and 2.5 ms names. |
| P09 · Backend and Platform | [Signed continuations](../api-java/src/test/java/com/illamhelp/api/common/RankedPagingHttpTest.java) bind viewer, surface, filters, ordering, position and original ten-minute deadline. Ranked jobs and directory searches freeze at most 200 distinct IDs in Redis and check up to twice page size plus two positions against current access. An empty page can advance. Expiry or eviction restarts, outage permits retry. Chronological lists use keysets. [16 sequential Redis samples](../tests/redis/ranked_window_memory.py) of 62,500 windows averaged 3,708 bytes each, projecting 3.45 GiB per million full windows before replicas and reserves. |
| P10 · Web, native and QA | Both themes passed page-two Back, retry and filter checks on desktop Chromium, mobile WebKit, Pixel 10 Android 17 emulator and iPhone 17 Pro Max iOS 26.5 simulator. Discover paged 20 + 5, workers 20 + 6 and each personal list 25 + 1. Browser lists added zero per-card applicant, profile or media calls. Native list-only probes saw no media traffic. Repeat on signed physical devices with slow connections, resume, permission denial, stale responses, revocation and session expiry. |

**P06 and P07.3 comparison.** The [1,200-job fixture](../api-java/src/test/java/com/illamhelp/api/jobs/DiscoverCandidatesHttpTest.java) recovered 612/612 chronological IDs over seven nonempty queries and zero private-only hits. With 2,049 connections, three hits required 29 estimated scan rows. Source caps do not bound rows examined. The [synthetic pilot](../tests/postgres/fixtures/discover-pilot-grades.json) scored mean nDCG@10 of 0.9476 Recommended, 0.9162 Newest and 0.6143 PostgreSQL text over six relevant queries. Empty queries were 1, 1 and 3 of seven. English Kochi regressed 7.2% against Newest. No independent grades are recorded.

Freeze blinded, time-separated judgments by region, language and supply. Compare all orders and candidate engines on identical permissions, including restricted best matches, sparse districts, common names, denied location, aliases, typo and exact-radius boundaries. Include English, Hindi, Marathi, Malayalam, transliteration and code-switching. Never infer sensitive traits from names, location or graphs. Require ≥95% recall against the exhaustive top 100 or eligible supply if smaller, 100% eligible exact handle top-one, zero forbidden hints and no duplicate IDs per window. Proposed maximum relative nDCG@10 regression is 5% per cohort. Report uncertainty, empty results, concentration and newcomer exposure. For general search, compare PostgreSQL with and without optional OpenSearch keyword hints under the same concurrency and approved relevance and latency thresholds. Measure database work on filter-only queries too. The index cannot restrict eligible rows before the limit. Retain Newest for unqualified cohorts. Review builds may use `illamhelp.discover.recommended-enabled`.

## P11 command verification

**Backend and QA.** Each job or connection POST, contact write, direct block, safety filing and staff badge PATCH requires an actor- and operation-scoped `Idempotency-Key` bound to target and payload. Keep member keys through renewal, same-tab reload and secure native restart. A staff badge retry rechecks the current role, resolved member and badge under lock. A superseded action cannot write again. Expiry is 24 h with five minutes forward skew. Missing or malformed returns 400, changed input or expired action 409. Commit receipt, change, audit and intended notifications together. Replay returns the current authorized resource. Business uniqueness survives expiry. [Command tests](../api-java/src/test/java/com/illamhelp/api/MemberCommandHttpTest.java) · [Client journal](../packages/shared-types/test/member-commands.test.ts)

- Two-way blocks hide both members’ listings and prevent new applications or assignment. Assigned participants keep job management. Withdrawal and rejection are final. Local races produced one winner and one notification each to poster and worker. Worker starts, owner completes and records payment sent, worker acknowledges receipt, owner closes. Payment steps only record statements.
- Crossed invitations yield one request. A renewed invitation uses a new ID. Block uses the relationship ID. The 31st new or renewed invitation to a recipient in one UTC hour returns 429 without consuming a slot. Verify outbound limits and effective behavior across devices.
- Contact requests, approvals, refusals, withdrawals and revocations use the same receipts. [Contact races](../api-java/src/test/java/com/illamhelp/api/ConsentCommandHttpTest.java) exercise competing decisions, blocking, expiry while waiting and duplicate delivery. Preserve the original revocation time and reason.
- Measure receipt cleanup, assignment lock duration and WAL by competing applicant count. Keep rejection of competitors atomic unless every read and mutation can immediately derive the losing state before deferred processing. Resolve applicant reachability beyond 100, verification at selection and Start, and other mutation guarantees under [REL-004](brd/service-quality.md#transactions-asynchronous-delivery-and-failure-containment).

## P12 identity and revocation verification

Use [disposable issuer and mailbox fixtures](qa/automation.md) for password registration. Check that the first response contains no session, a pending identity cannot be discovered and confirming the email still requires a fresh sign-in. Verify renewal and staff MFA with a verified address. Limit resend traffic independently of login traffic.

**Identity, Privacy and QA.** The next read after revocation must withhold the field. Recheck current member, receipts, deletion marker, relationship, grant and field policy. Report policy outage separately from denial. [Local checks](../api-java/src/test/java/com/illamhelp/api/AccessRevocationHttpTest.java) covered revoked grants, stale alerts, blocks and deletion. Browser and simulated phone sessions renewed and logged out. [Redis tests](../web/src/lib/server/session-renewal.test.ts) coalesced refreshes and prevented late renewal after logout. Separate sessions may remain active, issued access tokens may outlive logout until expiry, and offline logout only clears local credentials. Repeat under clustered identity failover and key rotation.

Approved direct playback can admit **new requests for up to 60 seconds** on an already-issued URL. A running transfer can finish. Deny fresh signing after lost entitlement and test a fresh range after expiry. Local profile access returned 206 then 403. Resolve the [assigned-job block exception, MED-012](brd/trust-operations.md#media-submission-access-and-removal) separately.

**P12.3.** Dedicated staff MFA and active-role checks, [scoped secret rotation](../api-java/src/test/java/com/illamhelp/api/RuntimeIdentityTest.java) and [audit rollback](../api-java/src/test/java/com/illamhelp/api/StaffAuditHttpTest.java) passed locally. The API pods excluded bootstrap credentials. Old Keycloak and Silo secrets failed with 401 and 403 respectively. Allow for 60-second service tokens and reissue interrupted tickets. Realm `manage-users` still covers staff, and storage reads and erasure span three media buckets. Reduce excess scope, audit privileged access without content or signed URLs and verify [document and badge restrictions](brd/trust-operations.md#private-verification-and-profile-badges). Keep optional analytics disabled pending consent-aware, bounded post-commit delivery independent of verification success.

## P13 outbox and search recovery

**Backend and Platform.** PostgreSQL Discover postings update synchronously. The leased relay claims 16 references, publishes with stable IDs to JetStream outside the transaction and completes only the current lease after acknowledgment. Search resolves the current job head. Only public posted content enters the optional index. Newer tombstones protect closed, restricted and erased jobs. Media queue and notification writes remain transactional.

[Local replay](../api-java/src/test/java/com/illamhelp/api/events/OutboxRelayIntegrationTest.java) survived lost publisher and consumer acknowledgments, parked a failure after eight attempts and preserved erasure through rebuild and alias rollback. Discover saw a post in 51 ms with relay stopped. Optional index visibility took 1.569 s. One worker drained skewed publication and replay in 24.049 s. These are individual samples.

Budget seven-day published-row and stream retention, ten-minute broker deduplication, the local 512 MiB reject-on-full stream and retained job IDs/revisions against outage duration and privacy rules. Alert on oldest pending, parked and failed work. Replay beyond deduplication, require durable idempotent effects, compare both search engines under churn and overload, and cap database fallback independently. For missing events follow [snapshot, replay, parity checks and rollback](PROTOBUF_INTERNAL_EVENTS.md#online-search-rebuild-and-rollback).

## P14 interactive overload

**Platform and API.** The [Helm budget](../infra/kubernetes.md#interactive-overload) includes serving, surge, draining, scanner, cleanup and reserve connections. Default allocation is 3 × 18 + 24 + 20 = 98 of 100. Two serving pods at 11 each require 5 × 11 + 24 + 20 = 99. Check overlap during rollout. Measure lock, pool, statement and combined upstream timeouts before increasing replicas.

[Admission checks](../api-java/src/test/java/com/illamhelp/api/config/AdmissionHttpTest.java) protect booking, contact decisions and session recovery from general and Apply pressure. Refresh and logout each have one slot per process. Only refresh uses the database. Track the REFRESH and LOGOUT admission metrics separately during provider stalls. HTTP and unary gRPC cap inbound messages at 256 KiB. Saturation returns 503 with retry guidance or `RESOURCE_EXHAUSTED`. During a local 60-second PostgreSQL pause both API processes stayed live, withdrew readiness within 1.639 s and recovered within 0.413 s. An admitted logout drained successfully. Two web processes isolated synthetic Redis sessions and immutable assets.

[Fixed-window quotas](../infra/kubernetes.md#request-quotas) and admission slots protect different resources. A full window can refuse even when slots are free. Count admitted, limited and capacity-refused attempts separately for the shared store and each local fallback. Compare the number of active replicas and any restarts with the aggregate allowance. The admission metric alone cannot establish those totals.

**P14.3 hosted checks**

- Require TLS, correct compiled origins, durable Keycloak database, restricted service access and egress, encryption, private diagnostics, immutable images, resource limits and safe disruption settings through the existing charts. Render both configurations in CI. Reject unsafe routes and missing secrets. Prove policy enforcement at ingress.
- Trace edge, web proxy, Envoy, HTTP/RPC, database, identity, storage and workers with bounded labels. Exercise shared carrier IPs, proxies, account limits, upload count and bytes across transports, Redis fallback, slow dependencies and graceful drain. Keep traffic off unready pods. Background and staff activity must leave interactive actions and recovery slots available. Reconcile long moderation calls after gateway timeout.
- Compare two accounts and signed-out sessions across replicas after logout and revocation. Cache only suitable public assets, never personalized responses. Measure static asset hits, origin savings, bundles and playback startup. Check staff-only metrics, pool waits, queue age, oldest deletion, replay lag, credential failures, saturation and egress. Deliver a real test alarm to the designated test receiver and exercise its runbook.

## P15 media and cleanup

**Media, Trust and Platform.** Use [direct transfer](../api-java/src/test/java/com/illamhelp/api/storage/DirectUploadContractTest.java) with 15-minute create-only tickets, verified size and checksum, 10 MiB photo and 100 MiB video limits. Per owner allow 16 unconfirmed tickets across purposes, 64 unfinished job/profile items and a separate 64 for documents. Completion must precede 24 hours. Sweep abandoned versions and late arrivals alongside the two-day unconfirmed storage rule.

[Local lifecycle checks](../api-java/src/test/java/com/illamhelp/api/media/MediaLifecycleIntegrationTest.java) covered one task per completion, single notice on identical review, unsigned pending/rejected denial and private galleries. Chromium and WebKit saw PUT 200, replay 412 and range 206. With 64 queued video placeholders and a blocked scan, 20 Discover reads and one cancellation took 160 ms total. All 256 readiness checks succeeded during a 75-second API rollout. Interrupted cleanup resumed across 35 targets. External claims handle 16 targets and listings 32 versions at once. Initial relational capture still uses one transaction.

Repeat with real codecs, concurrent uploads and staff decisions, signed physical phones, scanner outage, worker death, replacement and scratch exhaustion. Bound decoder CPU, memory, disk and time. Confirm obsolete leases cannot publish, unverified files stay private, isolated document screening works and cleanup, login and booking meet budgets. Measure scanner capacity and staffed review delays independently. Local control-flow fixtures cannot qualify detectors.

## P16 mixed member workload

Enable the private local Mailpit service for this disposable kind run. The driver confirms each synthetic mailbox through the in-cluster issuer and signs in before timing the workload. Discard the test identities and inbox with the stack. A registration receipt alone cannot authorize workload traffic.

[Recorded samples and reconciliation](evidence/marketplace-capacity-local.json.gz) · [Driver](../tests/capacity/marketplace.py) · [Operations](../tests/capacity/member-load.mjs) · [Seed](../tests/capacity/seed.sql)

The 30 November 2026 kind run used a modified tree based on `150c615`. The shared Docker VM had 10 CPUs and 7.75 GiB. Each API pod had one CPU, 1 GiB and 11 database connections. Seed 1616 scheduled eight members across 4,000 jobs (80% Pune, 20% Kochi, 25% open), 200 workers and 193 additional write/playback jobs. Every 20 journeys included seven Discover, four worker searches, two applications, one cancellation, one grant, one session renewal and four fresh media links with verified 64 KiB MP4 ranges. About a quarter of page journeys requested a continuation.

| Phase | API pods | Duration | Offered and completed journeys/s | Successful | Scheduled-start p95 / p99 | DB CPU s per 1,000 successes | WAL bytes |
|---|---:|---:|---:|---:|---:|---:|---:|
| PostgreSQL restart | 2 | 20 s | 2 | 40 | 251 / 751 ms | 14.07 | 2,170,904 |
| Warm | 2 | 20 s | 2 | 40 | 237 / 578 ms | 15.33 | 54,136 |
| Burst | 2 | 20 s | 12 | 240 | 29 / 43 ms | 5.28 | 300,600 |
| Steady | 2 | 180 s | 4 | 720 | 47 / 126 ms | 7.95 | 946,336 |
| One available | 1 | 60 s | 4 | 240 | 33 / 95 ms | 7.79 | 799,104 |

All 1,280 scheduled journeys succeeded with no observed drops or partial pages. SQL reconciled actor and target for 128 applications, 64 cancellations and 64 grants. All 256 ranges matched. Both markets matched exhaustive Newest top five. Peak in flight was two and maximum sampled backlog was one event aged 50 ms. Sampling can miss brief waits.

Only Newest was advertised. Web, admin, scanner, cleanup and ClamAV were scaled down for this fixture. It excludes rendering, uploading and decoding. Resource counts include monitoring and background renewal. Setup failures under swap pressure and an initial run requesting disabled Recommended were excluded. Restart cleared shared buffers but retained host cache. The short burst followed warming. No sustainable ceiling, full cold-cache tail or monetary cost follows from these samples.

## Rehearsals

Run from the repository root against [disposable environments](qa/fixtures.md) with independent test credentials. Keep secrets, account files and private captures outside source control. Do not count skipped live checks as passes.

1. **P02–09, P11–15.** Follow the [CI database step](../.github/workflows/ci.yml) for PostgreSQL 18, `people_contract`, `PEOPLE_TEST_DB_PORT`, `PEOPLE_TEST_DB_PASSWORD`, `REDIS_URL`, [storage](../scripts/with-media-storage-fixture.sh) and [outbox](../scripts/with-outbox-fixtures.sh) fixtures. It runs job and directory SQL contracts, concurrent edits and the workspace suite. For targeted database-backed Java verification run `mvn -f api-java/pom.xml clean verify` with those services. The two SQL profiles below require separate empty databases on the disposable PostgreSQL container named by `$postgres`. Run the evaluator after `DiscoverRankingHttpTest` emits its pilot file. Use a separate adjudicated copy for import.

```sh
python3 tests/postgres/profile_job_detail.py docker exec -i "$postgres" psql -U postgres -d job_detail_profile
python3 tests/postgres/profile_job_inventory.py docker exec -i "$postgres" psql -U postgres -d postgres
python3 tests/redis/ranked_window_memory.py
python3 tests/postgres/evaluate_discover_ranking.py
python3 tests/postgres/evaluate_discover_ranking.py --blind "$NEW_PRIVATE_SHEET"
python3 tests/postgres/evaluate_discover_ranking.py --review "$COMPLETED_SHEET" --manifest "$MANIFEST" --register "$LIVE_REGISTER"
```

Follow [fixture intake](qa/fixture-provenance.md) for external grades and custom Discover inputs. Keep review sheets in private storage and use a new output path.

2. **P10.** Point a local development API at fresh `illamhelp_p10_local`. Run `python3 tests/fixtures/member_lists.py --account-file "$QA_ACCOUNT_FILE"` with a new private path. Export its `username`, `password` and `other` as `PW_LIST_QA_USER`, `PW_LIST_QA_PASSWORD` and `PW_LIST_QA_PEER`. Set `PW_API_BASE_ORIGIN` to that API origin and `PW_REUSE_EXISTING_SERVERS=true`. Run `PW_HEADLESS=true PW_VIDEO=off corepack pnpm exec playwright test -c tests/playwright/playwright.web.config.ts tests/playwright/web/list-journeys.spec.ts`. Repeat with `PW_LIST_QA_EXPIRY=true` for the live ten-minute deadline. For separate partial-result trials set a short transaction idle timeout, hold `LOCK TABLE job_discover_postings IN ACCESS EXCLUSIVE MODE` in an isolated fixture transaction, run the partial job search cases with `PW_LIST_QA_PARTIAL=true` and roll back immediately.
3. **P12.** For timed expiry set `P12_S3` to loopback HTTP storage with scoped `MEDIA_ACCESS_KEY` and `MEDIA_SECRET_KEY` and a three-byte object `revocation/sample` in private `illamhelp-quarantine`. For [rotation](../infra/kubernetes.md#prerequisites) add an unrelated `outside-media` bucket, `P12_RUNTIME_IDENTITIES=true`, loopback `P12_KC` and `KEYCLOAK_SERVICE_SECRET`. Run `mvn -f api-java/pom.xml -Dtest=RuntimeIdentityTest test` before and after replacing both secrets with stable account IDs. Verify replacement pods, member registration and signed upload.
4. **P14.** After packaging the API run `python3 -B tests/overload/rehearse.py api-java/target/*.jar`. Run `corepack pnpm --filter @illamhelp/web build` then `python3 -B tests/overload/web_cache.py`. These scripts manage isolated fixtures.
5. **P15 and P16.** Use separate fresh kubeconfigs and private environment files per run. Export `KUBECONFIG` and `ENV_FILE` explicitly. Verify the cluster name is unused and the active context matches the new kind cluster. For P15 run `export KIND_CLUSTER=illamhelp-p15-fixture`, run the three Make targets below with that cluster, then `python3 tests/media/rehearse_worker_roles.py` and `make k8s-smoke`. This temporarily stops the scanner.
6. **P16 only.** Start again with an isolated context. The driver checks node identity, an empty jobs and users database and two ready API pods. It restarts fixture PostgreSQL, reduces serving pods to one for the final phase and restores two afterward. Use a new output filename each time. Record any changes to the historical footprint.

```sh
export KIND_CLUSTER=illamhelp-p16-fixture K8S_IMAGE_TAG=p16-local K8S_KEYCLOAK_PERSISTENCE=true
make k8s-create
make k8s-build-load
make k8s-up ENV_FILE="$ENV_FILE"
helm upgrade illamhelp-app charts/illamhelp-app --reuse-values -n illamhelp --wait \
  --kube-context kind-illamhelp-p16-fixture --set api.replicas=2 --set api.databaseBudget.poolPerPod=11
corepack pnpm --filter @illamhelp/media-client build
corepack pnpm --filter @illamhelp/shared-types build
python3 -B tests/capacity/marketplace.py --output reports/capacity/marketplace.json
```

## Recovery, release and further investment

**P17 recovery.** Assign maximum loss and recovery time per store. Use independently protected encrypted backups, PostgreSQL point-in-time recovery, persistent identity state, object versions, Redis session policy, event state, keys and configuration. Document restore order and rebuildable projections. Rehearse missing keys, zone loss and [release rollback](../infra/kubernetes.md#validation-and-rollback). Before opening reads, replay later erasures and revocations, reconcile every acknowledged booking and object reference, rebuild search and drain events idempotently. Verify identities, private access and deletion through deployed clients. Time each step and retain operator evidence, including backup and deletion-marker expiry.

**P18 marketplace trial.** Define consenting cohorts, market or time clusters where inventory is shared, assignment unit, statistical power, guardrails and stop thresholds before exposure. Deduplicate actual impressions and exclude prefetches and retries. Keep independent Jobs and People controls with authorized deterministic alternatives under admission limits. For Jobs measure unique discovery sessions leading to accepted eligible applications within a proposed 14-day window, time to first qualified applicant, completion, cancellation and poster concentration. For People measure exact lookup success and unique accepted connections per inviter alongside declines, blocks and invitations per recipient. Review provider exposure, privacy, latency and costs by intent after outcomes mature.

**P19 measured triggers.** Retain the current design where it meets targets.

- For missed relevant supply, shadow multilingual approximate nearest-neighbor retrieval. For weak order with good recall, compare a learned ranker on identical candidates with position and selection bias controls. Use permitted time-split data, subgroup errors, memory, cost, repeatable benefit and deterministic rollback.
- If retrieval saturates, test routed OpenSearch partitions with bounded fan-out, regional top-K merge, hot-city splits and boundary checks. Cache only public candidate IDs or taxonomy with expiry, invalidation and stampede protection. Add replicas only where lag is safe. Keep permissions and read-after-write authoritative.
- For maintenance pressure test partition pruning, index builds, rollover and erasure. For a measured writer ceiling test aggregate ownership with one winner per job, unique handles, cross-partition consent, rebalancing under traffic and complete deletion. Another region requires latency, residency and recovery goals, leader fencing and tested failback. Any seven-digit durable-write commitment requires a dedicated distributed benchmark including failure semantics, duration, footprint and total cost.
