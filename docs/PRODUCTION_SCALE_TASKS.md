# IllamHelp production scale task register

[Implementation plan, ranking algorithms and release criteria](PRODUCTION_SCALE_PLAN.md)

This register tracks the work from a member opening Discover or People through a verified release. The parent task closes when its acceptance check passes and its evidence is recorded. Check a subtask when its stated deliverable exists. Record the date, build or revision, environment, outcome and link to evidence when moving a task to review or done. Keep the IDs stable across PRs and handoffs.

| Status | Meaning |
| --- | --- |
| Ready | Dependencies permit work to start. |
| Planned | A named prerequisite is open. |
| Draft | Implementation or evidence exists in the working tree. |
| In review | The change and its acceptance evidence are available to review. |
| Done | Acceptance was verified at the stated scope. |
| Conditional | Start only if a named measurement justifies investigation. |

**29 November 2026.** The owner confirmed a single pre-production app contract. The API, member web, admin and native clients use the same first-party routes. The fresh PostgreSQL schema contains the public-only People directory, job audience rules, search indexes and moderation tables. P04 passed locally. Discover and the three personal lists now use scoped reads. [Project rules](../AGENTS.md) · [People checks](PRODUCTION_SCALE_PLAN.md#people-directory-verification) · [Job list contract](PRODUCTION_SCALE_PLAN.md#open-inventory-and-personal-list-contract)

**Verified locally, 30 November 2026.** 41 of 59 subtasks are checked. P16.1 verified the seeded mixed workload against the local Helm deployment. [P16 workload](PRODUCTION_SCALE_PLAN.md#p16-mixed-member-workload) P15 passed the local media, worker isolation and erasure checks. [P15 verification](PRODUCTION_SCALE_PLAN.md#p15-media-and-cleanup-verification)

P14.1 and P14.2 passed the local rehearsal. P14.3 and forecast-load qualification remain open. [P14 measurements](PRODUCTION_SCALE_PLAN.md#p14-interactive-overload-verification) P12 and P13 passed locally. [P13 relay and rebuild verification](PRODUCTION_SCALE_PLAN.md#p13-outbox-and-projection-verification) P11 passed its eight database-backed HTTP tests for concurrent decisions, replay and invitation pressure. The P11 Maven build reported 225 tests, zero failures, zero errors and one optional live ClamAV skip. All 107 JavaScript tests, workspace lint and type checks passed. P10 previously passed on desktop Chromium, mobile WebKit, native Android and native iPhone in both themes. [P11 command verification](PRODUCTION_SCALE_PLAN.md#p11-command-verification) · [P10 client checks](PRODUCTION_SCALE_PLAN.md#p10-member-list-verification) · [P09 paging verification](PRODUCTION_SCALE_PLAN.md#p09-paging-verification)

**Earlier milestones.** The P07 database-backed Maven build ran 201 tests with zero failures, zero errors and one optional live ClamAV skip. All 94 JavaScript tests, workspace lint and type checks passed. Chromium verified a real order reversal in P07. The earlier P05 device runs verified the job-list contract. A packaged-jar smoke test read a member’s own media and denied that member access to the staff moderation queue through the current gRPC routes. The Helm chart rendered the web session proxy ahead of the general REST route. P06 passed its local candidate-retrieval gate. P07 ranking is available for pre-production review. Independent P07.3 relevance qualification and sustained capacity qualification remain open. P16.1 has local mixed-traffic evidence. [P06 measurements](PRODUCTION_SCALE_PLAN.md#p06-candidate-retrieval-verification)

## M0 · Establish the baseline

### P01 · Agree discovery and capacity targets

Ready · Product and platform · Priority P0 · Dependencies: none.

- [ ] P01.1 Define the launch markets and active-job fraction, estimated peak page starts, subsequent pages, commands/s, byte traffic, geographic skew and growth scenarios. Record assumptions separately from observations.
- [ ] P01.2 Decide hard filters, reapplication after withdrawal/rejection, block semantics across both surfaces, exposure of coarse place names, and what eligibility change takes effect on the next read. Product confirmed two-way job blocking with an assigned-participant exception and permanent withdrawal/rejection on 29 November. The current implementation uses a separately entered optional city or district on Discover cards. Product confirmation of place disclosure and the remaining hard filters is open.
- [ ] P01.3 Agree outcome definitions, measurement consent, latency and freshness targets, error budget, recovery objectives and maximum test spend. Record an owner for each open estimate.

Acceptance: a reviewer can size a Pune search burst and a popular job's Apply burst independently, and can identify who decides a disputed eligibility rule.

### P02 · Reproduce the current journeys

Draft · QA and backend · Priority P0 · Dependencies: none.

- [x] P02.1 Seed a worker, poster, stranger, accepted connection and blocked pair. Include one old eligible job behind 101 newer unsuitable postings, a restricted locality and two similarly named members. The chronological page omitted the eligible Pune job; scoped SQL returned it. [Executable baseline](../tests/postgres/job_search_contract.py)
- [ ] P02.2 Trace open, search, paginate, view detail, apply, invite and block through web, Android and iPhone. Record HTTP/gRPC calls, SQL calls and bytes for 1, 10 and 25 cards.
- [ ] P02.3 Preserve fixture seed, revision, data sizes and scripts. Record cold/warm timings and failure behavior separately from the earlier 48-job text-search pilot. The [point-lookup profile](../tests/postgres/profile_job_detail.py) records first-execution and warm results at 1,000 and 100,000 jobs. Cold-cache and complete journey measurements remain open.

Acceptance: another engineer can reproduce the missing job, the private-derived People match and the observed fan-out using synthetic data.

## M1 · Correct jobs and directory reads

### P03 · Remove private job history from People search

Done locally · Backend and QA · Priority P0.

- [x] P03.1 Define the People projection in the fresh schema using only public profile inputs. Job writes do not update the directory. [Schema](../infra/db/migrations/V0001__baseline.sql)
- [x] P03.2 Filter blocked pairs before limiting, preserve exact handle matches, and return only public card fields.
- [x] P03.3 Test search, service edits and both directions of a block on fresh PostgreSQL. [Contract](../tests/postgres/people_search_contract.py)
- [x] P03.4 Check the member HTTP response, including service names containing commas, against the fixture shared by web and native clients. [HTTP contract](../api-java/src/test/java/com/illamhelp/api/connections/PeopleSearchHttpTest.java)
- [x] P03.5 Verify simultaneous username and profile edits in both write orders on 25,000 synthetic members with restricted job locations. Passed on fresh PostgreSQL 18. [Concurrency check](../tests/postgres/people_concurrency.py)

Acceptance: searching for the private job locality gives an unrelated viewer zero hits. A member offering the trade with zero posted jobs appears. Blocking removes the match on a subsequent request. Web and native clients can read the same card.

### P04 · Open the right job directly

Done locally · Backend and clients · Priority P0 · Dependencies: none.

- [x] P04.1 Add a permission-checked point lookup by job ID and a minimal detail response. Cover the poster, eligible viewer, former connection and unrelated viewer.
- [x] P04.2 Replace the web list-and-find lookup and route native detail/deep links through the authorized endpoint. Fetch protected applicant and media data only when needed.
- [x] P04.3 Check a deep link after scope change and assignment; make unknown and inaccessible jobs indistinguishable to unauthorized viewers.

Local evidence on 29 November 2026 covers HTTP, PostgreSQL query plans, Chromium, Pixel 10 (Android 17) and iPhone 17 Pro Max (iOS 26.5) simulator checks. [Job detail verification](PRODUCTION_SCALE_PLAN.md#job-detail-verification)

Acceptance: an eligible member opens an older job directly with one detail request; an unrelated member gets the same unavailable response for a restricted and an unknown ID.

### P05 · Separate open work from personal job records

Done locally for the chronological lists · Backend and clients · Priority P0.

- [x] P05.1 Define the authenticated Discover, Posted, Assigned and My applications reads. [Read contracts](PRODUCTION_SCALE_PLAN.md#open-inventory-and-personal-list-contract)
- [x] P05.2 Index open jobs by area, trade and descending time/ID. Apply ownership, audience, application and requested location filters before limiting. Fetch applicant counts for one owner page in bulk.
- [x] P05.3 Verify older eligible jobs, missing coordinates, the exact radius boundary, cancellation, connection loss, cursor scope and unavailable applicant counts. [HTTP and PostgreSQL tests](../api-java/src/test/java/com/illamhelp/api/jobs/JobListsHttpTest.java)

Acceptance: a matching older job is returned on the first scoped page. A filled job is absent from open inventory and remains visible in the appropriate personal history. Counts errors remain distinguishable from zero.

## M2 · Rank, page and render

### P06 · Generate Jobs candidates within a fixed budget

Done locally · Search and data · Priority P1 · 29 November 2026 · Working tree based on `150c615`.

- [x] P06.1 Implement local trade, lexical, recent-area and accepted-connection sources with per-source limits and query plans. Cover district boundaries, high-degree members and explicit India-wide queries.
- [x] P06.2 Maintain the trade/place aliases and implement native-script, transliterated and typo lookup with ambiguity handling. Include unknown coordinates and denied device location.
- [x] P06.3 Batch-check eligibility, deduplicate and cap the refill. Instrument examined rows, returned IDs, elapsed time and degraded sources.

Acceptance: on sampled markets, compare the shortlist with exhaustive eligible results. Initial target is recall@100 of at least 95%. A slow source yields a partial response or retryable error. An exact radius never silently widens.

**Result.** All seven nonempty sampled queries recovered the complete chronological top 100 or the full eligible supply, totaling 612/612. Both privacy probes returned zero. The high-degree connection source returned three jobs in 29 estimated scan rows. Timeout injection, post-retrieval revocation, disjoint refill and admission tests passed. Both Maven configurations passed their coverage gates. The scoped comparator passed again at 100,000 open jobs. [Environment, per-source query plans and test results](PRODUCTION_SCALE_PLAN.md#p06-candidate-retrieval-verification)

### P07 · Order Jobs for a worker's intent

In review · Search and product · Priority P1 · Both orders verified locally on 29 November 2026, working tree based on `150c615`. Production qualification remains open.

- [x] P07.1 Implement explicit-query match tiers, browse scoring, time decay, proximity, missing-input rules, poster diversity and stable ties. Record the evaluated configuration in Git.
- [x] P07.2 Provide Recommended and Newest orders and a truthful, coarse reason per card. Reproduce the worked Pune example in both orders.
- [ ] P07.3 Compare against chronological and existing text search using blinded graded judgments and frozen evaluation data by language, area and supply. Review new-poster exposure and empty results.

Acceptance: exact matches win their tier, the published score example is reproducible, and each launch cohort meets the plan's judged relevance gate or remains in shadow.

**Result.** Recommended placed the 2 km, 12-hour Pune job first (0.9293). Newest placed the 8 km, 2-hour job first (Recommended score 0.8666). Both excluded the restricted and out-of-radius jobs. The three-order engineering pilot, frozen grades and blind review export are available. The owner confirmed that there are no independent grades. P07.3 requires held-out reviewer judgments before launch. The database-backed and default Maven builds passed their coverage gates. All 94 JavaScript tests, lint, type checks and the Chromium sort-and-apply workflow passed. [Scores, cohort results and reproduction steps](PRODUCTION_SCALE_PLAN.md#p07-ranking-verification)

### P08 · Separate People lookup, worker discovery and invitations

Done locally · Search, product and backend · Priority P1 · Depends on P03 and P01.

- [x] P08.1 Provide exact-handle and name lookup with deterministic disambiguation, bounded candidate counts and coarse locality filters.
- [x] P08.2 Rank eligible workers using offered service and chosen locality. Specify cold start, ties, fresh profiles and sparse supply.
- [x] P08.3 Page incoming invitations and existing connections separately; suppress pending, connected, blocked or recently declined members in suggestions as appropriate. Batch relationship/action state.

Acceptance: an exact eligible handle ranks first; a zero-history plumber is discoverable; an invitation remains actionable regardless of directory rank. Private search terms and blocked pairs never reappear in suggestions.

**Result on 29 November 2026.** On fresh PostgreSQL 18, the three incoming invitations stayed independently actionable behind 105 newer outgoing requests. All 114 relationship rows paged exactly once. A block between directory pages removed the worker, and cursors from other viewers or filters were rejected. The 25,000-profile fixture verified bounded retrieval, daily rotation and concurrent profile edits. Four desktop and one Expo mobile-browser workflow passed. Native device verification is tracked in P10. [Full results and reproduction fixtures](PRODUCTION_SCALE_PLAN.md#p08-people-verification)

### P09 · Keep paging stable when inventory changes

Done locally · Backend and platform · Priority P1 · Builds on the implemented P07 ranking and P08 directory.

- [x] P09.1 Bind opaque ranked cursors to viewer, filters, ranking configuration fingerprint, position and expiry. Implement bounded ordered windows, restart handling and chronological keysets.
- [x] P09.2 Separate shared public candidate caches from viewer-specific pages. Recheck current access before every card and declare a bounded policy for holes.
- [x] P09.3 Exercise refresh, filter change, expired cursor, cache loss, cross-account reuse, block and job assignment between pages. Measure session memory at forecast concurrency.

Acceptance: no duplicate ID across a window, zero unauthorized cards after a committed restriction, and a clear transition to chronological browsing when recommendations are exhausted.

**Result on 29 November 2026.** Jobs and People kept the original order of surviving results after an assignment, visibility change, block or deletion. Cross-account reuse, changed filters, cache eviction and expiry at ten minutes required a fresh search. Three desktop Chromium workflows and one Expo mobile-browser workflow passed. Redis measurements across 16 shard-sized samples project 3.45 GiB for one million full windows before replication and headroom. [Tests, method and limits](PRODUCTION_SCALE_PLAN.md#p09-paging-verification)

### P10 · Wire the journeys across member clients

Done · Web, native and QA · Priority P1 · Verified locally on 29 November 2026.

- [x] P10.1 Wire Discover, People and personal lists on desktop/mobile web, Android and iPhone. Preserve Back position and handle loading, exhausted, empty, degraded and retry states.
- [x] P10.2 Cancel superseded filters, coalesce refresh, batch card data and fetch media only on demand. Verify request traces at 1, 10 and 25 cards.
- [x] P10.3 Check exact-handle lookup, older eligible job, location denial, cursor expiry, contact revocation and a lost mobile response in both themes. Record device, build and traces.

Acceptance: the correct first page works on all four surfaces. Increasing visible cards creates zero additional count/profile/media requests at page open. A slow old search never overwrites the new result.

**Evidence on 29 November 2026.** All four surfaces restored the selected page-two job and worker and the older record in each of Posted, Assigned and Applications. Discover paged 20 + 5, People paged 20 + 6 and each personal list paged 25 + 1. Four expanded browser journeys passed, plus four partial-results checks and the live ten-minute expiry check. Both native apps handled a lost continuation and an expired cursor, stopped showing a revoked contact, and opened lists of 0, 1, 10 and 25 jobs with zero media gateway traffic. [Results, devices, request counts and reproduction](PRODUCTION_SCALE_PLAN.md#p10-member-list-verification)

## M3 · Protect the effects of every action

### P11 · Make job and relationship commands safe to retry

Done · Backend and QA · Priority P0 · Verified locally on 30 November 2026.

- [x] P11.1 Document actor, previous state, transaction boundary, idempotency key scope, expiry and replay response for posting, applying, withdrawing and assigning.
- [x] P11.2 Exercise two applicants, concurrent accepts, stale reapplication, retries after commit and booking/payment acknowledgements. Compare final state, audits and notification recipients.
- [x] P11.3 Exercise opposite-direction invitations, repeated accept/decline/block and changes made on a second device. Bound invitation pressure per recipient.

**Acceptance evidence.** The two-applicant race left one assignment. Both participants received their intended notification once. Replaying the five booking steps recorded each transition once. A withdrawn application stayed final, an old invitation could not dismiss a renewed one, and exactly one of two senders obtained the last recipient slot. Web and native transports preserved retry identity through a lost reply and token renewal. The native restart and browser reload logic were exercised in the shared journal suite. The P11 run used client tests and authenticated HTTP requests. The last device UI run was P10. [Test results and state contract](PRODUCTION_SCALE_PLAN.md#p11-command-verification)


### P12 · Preserve identity, permissions and revocation

Done · Identity, privacy and QA · Priority P0 · Verified locally on 30 November 2026.

- [x] P12.1 Bound onboarding and member-access checks; test token rotation, logout, Redis loss and account changes across concurrent clients.
- [x] P12.2 Check grants, blocked relationships and field-level disclosure at read time. Cover an open profile, an issued media link, a stale notification and an account under deletion.
- [x] P12.3 Verify admin MFA, scoped deployment identities, credential rotation and audit coverage. Exclude personal content from telemetry.

**30 November 2026, local verification.** The isolated, pinned Keycloak instance required an enrolled authenticator for the staff client. The packaged API accepted the synthetic admin after MFA, rotated its session and refused renewal after logout. The owner selected direct playback with a short expiry for already-issued links. Storage served the existing link inside its 60-second window and rejected it after expiry. A new link was denied immediately. The native Pixel and iPhone sessions each renewed and ended at the provider. The P12.1 and P12.2 Maven run reported 231 tests, zero failures, zero errors and one optional ClamAV skip. All 110 JavaScript tests passed. The real web, profile, notification, deletion, Redis and staff MFA checks are recorded in the [P12 verification results](PRODUCTION_SCALE_PLAN.md#p12-identity-and-revocation-verification).

**P12.3 rehearsal, 30 November 2026.** Both scoped credentials passed the API workflows before and after rotation against the pinned local services. The old credentials failed. PostgreSQL confirmed the staff read and decision events, including rollback of a badge change on audit failure. The full Maven build passed with 235 tests, one optional ClamAV skip and no failures or errors. A fresh kind deployment and a second Helm rollout verified bootstrap credential exclusion in both API pods. Registration and an authenticated read passed before and after rotation. The replacement pod issued a media ticket and verified a real signed upload. ClamAV was paused in the disposable cluster for memory. The Keycloak service can manage all users within the IllamHelp realm, including staff. [Scope and rotation results](PRODUCTION_SCALE_PLAN.md#p123-service-identities-and-staff-audit)

Acceptance: eligible data remains available during normal operation; a policy outage withholds protected fields. A request begun after revocation cannot retrieve the revoked contact field.

### P13 · Deliver committed changes to read models and workers

Done · Backend and platform · Priority P0 · Verified locally on 30 November 2026.

- [x] P13.1 Commit an ordered outbox entry with each relevant mutation. Add bounded claims, retries, poison-item handling and idempotent consumption.
- [x] P13.2 Rebuild active inventory from a snapshot plus replay. Handle duplicate, missing and out-of-order events and deletions during rebuild.
- [x] P13.3 Measure oldest pending event, posting-to-discoverable latency and catch-up under skew. Rehearse alias rollback without republishing erased data.

**Verified on 30 November 2026.** Broker acknowledgement loss produced one stored event. Consumer acknowledgement loss redelivered safely. An unroutable event exhausted its retries while a different job progressed. Snapshot replay recovered a missing delivery, and the rebuilt and rollback indexes both retained erasure. One local worker drained the skewed replay backlog in 24.049 s. Posting through another member’s Discover HTTP response took 51 ms with the relay stopped. Maven reported 234 tests, zero failures or errors and four optional skips. All 110 JavaScript tests passed. [Measurements, test scope and limits](PRODUCTION_SCALE_PLAN.md#p13-outbox-and-projection-verification)

Acceptance: killing a publisher after commit or a consumer before acknowledgment loses no committed change. Replaying an older event cannot resurrect a closed, erased or restricted item.

### P14 · Contain interactive overload

Draft · Platform and API · Priority P0 · Local overload controls verified. Forecast qualification depends on the P01 traffic mix and P02 baseline.

- [x] P14.1 Separate process liveness, startup and bounded readiness. Budget request deadlines and database pools across rolling replicas, workers and recovery.
- [x] P14.2 Apply admission/byte budgets to HTTP and gRPC and reserve capacity for booking, contact decisions and recovery. Include carrier NAT and distributed retries.
- [ ] P14.3 Set resource limits, graceful drain, restricted metrics and alerts. Test cache isolation, CDN/static delivery, slow dependencies and shared session stores.

**Verified locally, 30 November 2026.** During a 60-second database pause, both replicas stayed live, withdrew readiness within 1.639 s and recovered within 0.413 s. Booking cancellation completed with general and Apply slots occupied. The two-replica Redis rate limit held across retries. An admitted logout finished during graceful shutdown. Two web replicas preserved account isolation, shared revocation and static cache headers. The database-backed build reported 238 Java tests with four optional skips and no failures or errors. All 110 JavaScript tests passed. [Replica measurements, regression checks and reproduction commands](PRODUCTION_SCALE_PLAN.md#p14-interactive-overload-verification)

**Still open for P14.3.** Verify the deployed edge, deliver a test alert to a named receiver and collect traces through a rolling deployment at the agreed traffic mix. The owner supplied no numerical forecast on 30 November.

Acceptance: at forecast load a dependency slowdown or replica loss produces bounded errors and recoverable queues. Published traces identify where time and capacity were spent.

### P15 · Isolate media, moderation and deletion

Verified locally · Media, trust and platform · Priority P1.

- [x] P15.1 Preserve direct upload/playback, audience checks and verification-document isolation. Bound upload bytes, abandoned transfers and signed-link lifetime.
- [x] P15.2 Deploy bounded scanners and cleanup workers through existing Helm roles. Fence leases, checkpoint large deletions and reserve cleanup capacity.
- [x] P15.3 Exercise duplicate completion, scanner outage, admin decision replay, pending/rejected downloads and API load during a video backlog.

**Results, 30 November 2026.** Five focused PostgreSQL and Silo integration tests passed. They covered ticket limits, replay, private downloads, scanner failure, interrupted erasure and version cleanup. During a blocked scan with 64 pending videos, 20 Discover reads and a booking cancellation completed in 160 ms in the final run. A private verification upload could still start. The local Helm rehearsal verified worker isolation and served 256 successful readiness requests during an API image rollout. Chromium and WebKit passed direct file upload and HTTP range reads. A real block stopped new link issuance immediately, and Silo rejected the old link after expiry. The final build reported 243 Java tests with two optional skips and zero failures or errors. All 113 JavaScript tests and both native bundle exports passed. [Method and limits](PRODUCTION_SCALE_PLAN.md#p15-media-and-cleanup-verification)

Acceptance: pending media remains private, approved private media retains its audience, cleanup resumes safely, and interactive booking stays within its budget during a media backlog.

## M4 · Prove and release

### P16 · Measure sustainable capacity and cost

In progress · Performance, platform and QA · Priority P0. Five local scenarios ran through the existing Helm deployment. Release qualification still needs a forecast and a cost basis.

- [x] P16.1 Generate open-loop mixed traffic with reproducible seeds, skew and active fractions. Separate page reads, durable writes, identity traffic and media bytes.
- [ ] P16.2 Run cold, warm, burst, soak and one-replica-down scenarios. Capture offered/admitted/completed rates, queue growth, DB CPU, locks, WAL, latency, device timing and cost.
- [ ] P16.3 Publish the first limiting resource, tested envelope and independent cost per 1,000 journeys. Compare exhaustive recall on sampled markets after load.

**Local evidence, 30 November 2026.** All 1,280 journeys completed. PostgreSQL confirmed 256 durable mutations. Both markets returned the exhaustive Newest top five, and all 256 media ranges matched their checksum. The two-replica fixture completed all 720 journeys scheduled at four per second over three minutes. The p95 was 47 ms and p99 was 126 ms. With one replica available, all 240 journeys completed at four per second for 60 seconds, with a p95 of 33 ms and p99 of 95 ms. Longer runs, device timing, a service limit and a monetary cost basis remain open. Four unit checks passed for seed reproducibility, dropped and rejected work, resource accounting, and matching each committed write to its actor and target. [Workload and qualification limits](PRODUCTION_SCALE_PLAN.md#p16-mixed-member-workload)

Acceptance: operators can state the maximum tested mixed load with one replica unavailable, its p95/p99, backlog behavior and spend. Unmeasured scales are explicitly identified.

### P17 · Recover and roll back safely

Planned · Platform, database and privacy · Priority P0 · Depends on P12–P15.

- [ ] P17.1 Restore data, object access, identity and event state into an isolated environment. Replay later erasures before opening reads.
- [ ] P17.2 Rehearse fresh provisioning, restore the current schema and current app build into isolation, and verify access rules through the deployed service.
- [ ] P17.3 Record actual restore time and loss window, queue reconciliation and a tested operator runbook.

Acceptance: a timed drill meets the approved recovery objectives, preserves acknowledged booking outcomes, and keeps erased members and revoked disclosures inaccessible.

### P18 · Run the marketplace canary

Planned · Product, backend and operations · Priority P1 · Depends on P16 and P17.

- [ ] P18.1 Choose eligible markets and experiment unit, consent-safe attribution, sample size, observation window, guardrails and stop rules before assignment.
- [ ] P18.2 Use existing delivery tooling to release Jobs and People independently. Track accepted applications, provider exposure, invite acceptance and unwanted-contact signals.
- [ ] P18.3 Compare cohorts after outcomes mature. Record expand/hold/rollback, responsible reviewers, build and evidence in this register.

Acceptance: each surface has a recorded decision supported by outcome, privacy, latency and cost evidence. An operator can disable either ranking policy independently.

## M5 · Invest only at a measured ceiling

### P19 · Decide whether heavier infrastructure or models earn their cost

Conditional · Architecture, search and data · Priority P2 · Depends on P16 and relevant P18 evidence.

- [ ] P19.1 If lexical recall misses qualified multilingual results, shadow ANN retrieval. If retrieval succeeds but ordering fails, compare a learned ranker on identical candidates.
- [ ] P19.2 If retrieval saturates its budget, test routed shards and top-K merging. If authoritative writes saturate, test ownership by aggregate, hot-job serialization, rebalance and failure recovery separately.
- [ ] P19.3 Record adopt/defer per option, including incremental benefit, privacy impact, operability, cost and rollback. Include the decision to retain the current system when it meets the target.

Acceptance: each proposed investment has a measured trigger and a reproducible comparison, or an explicit reason to defer.
