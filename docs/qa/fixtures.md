# Test environments, data and decision tables

[Master plan](../../TEST_PLAN.md) · [Case catalogue](../../TEST_PLAN.md#case-catalogue) · [Execution records](execution.md)

## Environment contract

| Environment | Representative contents | Allowed work and readiness proof |
|---|---|---|
| Developer and PR | Pinned runtime, synthetic clocks, test doubles only in unit and component suites, fresh isolated database, temporary Redis and dedicated brokers | Lint, types, deterministic behavior, fixtures and contract checks. Prove selected database and endpoint are disposable. Record dependency identity and fixture seed. |
| Integration | Real Keycloak test realm, OPA, PostgreSQL, Redis, JetStream, private S3-compatible storage, Envoy, scanner, cleanup worker, isolated test inbox and optional index | Connect all test workloads using the normal [Compose or cluster process](../../infra/README.md). Verify health, issuer, client, HTTPS where required, private storage, role revocation, test-only destinations and clock synchronization. No shared operational credentials. |
| System and browser | Production-built member and staff web, native previews, real services and known cohort | Verify exact origins and bundle configuration. Preflight UI-only flow with clean profiles. Browser tools must never seed data, intercept requests, import app logic or use direct API assertions. Prepare roles only by permitted setup procedure. |
| Signed device qualification | Internal Android and iPhone builds against a dedicated hosted HTTPS environment, approved provider test users, signed associations and support destination | Verify build fingerprint, signer, OS, package identity, origin and install source. Require physical-device evidence for permissions, files, playback, secure storage, accessibility and handoff. |
| Capacity and continuity | Isolated hosted replica of candidate infrastructure, approved workload and cost, recoverable snapshot and fenced destinations | Verify budget cap, operator, rollback point, resource reserve, alert path and restoration drill. Prohibit stress, tampering, failover or restore trials on shared or live systems. |
| Field observation | After separate launch authority, eligible limited cohort only | Observe approved metrics, failure rates, complaint deadlines and guardrails. No unapproved tracking, production shadow exports, test complaints to real authorities or synthetic service leads to the public. |

Use existing [local setup](../../README.md#start-locally), [Kubernetes procedures](../../infra/kubernetes.md) and [schema bootstrap](../../infra/db/README.md). At entry capture build, chart, effective non-secret settings, clock source, fixture manifest, actor IDs as aliases, devices and cleaning owner. Verify environment access before every state-changing run. Set one-time test secrets via the approved mechanism. Never copy a personal account, production evidence or tokens into this repository.

## Actor and data construction

Map case-local aliases to these roles. Create a unique short lowercase run token, for example `ihqa24x`, and append role and sequence within the strictest selected username bound. Generate secrets per test in protected storage. Use a test mailbox controlled by QA for delivery and recovery. Use the reserved `.invalid` domain only when delivery is intentionally excluded. Use a controlled clock in backend tests, never change the operator's system clock.

| Alias | Baseline and setup | Negative twin |
|---|---|---|
| O or A | Onboarded poster with approved notices, public first name, coarse area and no offered trade. Create test jobs through allowed fixture boundary. | Same role but owns different work. Include a household with default categories to expose PRF-008. |
| W or B | Verified worker with an explicitly selected trade. Primary, alternate, email and address each have different synthetic markers. | Worker whose proof expires or is withdrawn after display. |
| V or C | Second worker with a different offer, unrelated to O until set up. Prepare cold-start and previously active variants. | Pending, declined or withdrawn relationship. |
| X | Stranger, no application, connection or grants. | Blocked viewer in both directions. Include unrelated account with same display name. |
| U | Unverified subject with missing documents. | Pending, rejected, superseded or mismatched evidence. |
| D | Member with no active job prepared for deletion. | Member with active commitments, interrupted external erasure or narrowly scoped hold. |
| S | Use separate staff identities for the redacted timeline, assignment supervisor, verifier, moderator and manual badge operator. Include a second verifier and an explicitly dual-granted reviewer. Check the expected grants after setup and verify retirement removes grants and assignments even after a lost setup response. Test MFA with approved fixtures. | Wrong client, dropped role, expired session, unauthorized override or same reviewer. If separation is missing, capture defect and block role-acceptance sign-off. |
| Guest | Clean browser or app installation, no analytics choice or active account. | Prior account signed out, stale deep link and previously granted optional measurement. |

Maintain contact, location, staff note and file-name markers per actor that comply with the valid field format. Use reserved synthetic values, an isolated messaging sink and controlled mock numbers. For leakage checks independently search response fields, decoded browser state, signed-link issuance logs, generated derivatives and export samples. Preserve only a field name, presence and redacted correlation in evidence. Never retain raw authorization headers, OTPs, signed URLs or identity documents. A legitimate owner read must return the marker to guard against a vacuous denial test.

## Booking state and access oracles

Use [marketplace cases](cases/marketplace.md) APP-001–008 and BKG-001–011. For each row and actor, attempt every action in the column vocabulary. Deny everything omitted. Repeat against a stale page and second account. Check returned state, underlying assignment and application references, audit, participant notices, next action and current discoverability. An unrelated actor never transitions another job. Each independent attempt requires its own job.

| Starting job | Poster permitted transition | Selected worker permitted transition | Other outcome or boundary |
|---|---|---|---|
| posted | Accept one eligible active applicant → accepted. Cancel → cancelled. May reject active applicants. | No selected worker yet. | Eligible non-owner can apply once and withdraw only while active. Rejected and withdrawn are final. |
| accepted | Revoke inside configured window → posted. Cancel → cancelled. | Start → in_progress with valid evidence. Cancel → cancelled. | Owner cancellation rejects accepted application. Worker cancellation withdraws it. A revoke does not revive previous losers. |
| in_progress | Complete → completed or cancel → cancelled. | Cancel → cancelled. | Revoke unavailable even inside time window. |
| completed | Mark sent → payment_done. | None | No cancellation or early receipt. |
| payment_done | None | Confirm receipt → payment_received. | Neither party can repeat a statement as a new step. |
| payment_received | Close → closed. | None | No settlement instruction. |
| closed or cancelled | None | None | Remain terminal under replay. Apply participant-history retention rules. |

Set the default acceptance instant to 10:00:00 UTC. With the default 30-minute window, test successful revocation at 10:29:59 and 10:30:00 and denial at 10:30:01. Race revocation against Start on an independent fixture. Separate new intent from same-key retry. Check command expiry, current access and stale invitation behavior in the [API rules](../../api-java/README.md#retrying-member-and-staff-commands).

| Relationship and viewer | Eligible open listing | New application | Profile gallery | Contact fields | Assigned job |
|---|---|---|---|---|---|
| Unrelated or pending | Public only | Only eligible non-owner without prior application | Deny | No full field | Only if actual participant |
| Accepted, no grant | Both audiences subject to status | Same eligibility | Approved only | No full field | Participant only |
| Accepted, active single-field grant | Same as accepted | Same eligibility | Approved only | Approved field for this recipient alone | Participant only |
| Expired, refused or revoked grant while still connected | Same as accepted | Same eligibility | Approved only | Withhold on next read | Participant only |
| Block in either direction | Hide both parties' listings | Deny | Deny | Withhold on next read | Keep assigned record. Test new job-media links separately under MED-012 and DEC-004. The current assigned-worker check can still issue a link after a block. |
| Deleted or unauthenticated | Deny member-only reads | Deny | Deny | Deny | No reusable access from a stale session |

Test all 15 non-empty subsets of the four contact types one at a time as grants against a four-field request. For narrower requests enumerate allowed subsets and also attempt empty, unrequested field, wrong recipient and mismatched connection. Swap grant direction and check at expiry minus one millisecond, expiry and plus one millisecond. Use an independent account for blocking and a separate active grant for policy outage. Never use an expired grant to claim a policy-outage result.

## Dataset partitions

Follow the [fixture provenance and withdrawal procedure](fixture-provenance.md) for labelled inputs. Confirm the exact digest, family, purpose, reviewers and current withdrawal register before use and again after restore. Synthetic tests exercise the check. They do not authorise collection.

| Pack | Set up | Oracle and edge trials |
|---|---|---|
| Search and People | English, Malayalam, Devanagari and transliteration, Pune and ambiguous place names, exact and related trades, near duplicates, empty trade, no rating, colliding handles, hidden best matches, frozen time. | [Search cases](../../tests/postgres/job_search_contract.py), [Pune example](../../api-java/src/test/java/com/illamhelp/api/jobs/DiscoverRankingHttpTest.java) and [directory fixture](../../tests/postgres/fixtures/people-search-response.json). Separately judge relevance and authorized IDs. Correct empty, sparse and unknown location outcomes. |
| Paging and clocks | For each page limit L use 0, 1, L−1, L and L+1 rows, equal timestamps and differing IDs. Use at least 101 application and review rows. Include expired cursor, late edit, revoked access and new inventory. | Assert unique IDs, deterministic authorized order, no implied count from a partial page, unchanged filter restoration and safe restart on expired or mismatched cursor. Cover 29, 30 and 31 invitations per recipient per UTC hour, then hour rollover. |
| Files | [Licensed test sources](../../tests/playwright/fixtures/SOURCES.md), generated benign work image, approved synthetic document, silent, spoken and multi-track samples, brief overlay, dark image, ambiguous appliance label and malformed fixture. | Record SHA-256, MIME, measured bytes, dimensions, streams, duration, language and known label. Compare 0, 1, exact maximum and maximum plus 1. Current ticket ceilings are 10 MiB image and 100 MiB video. A valid length does not prove valid content. Use a sanctioned harmless antivirus fixture in the isolated scan lab only. |
| Storage | Owner, authorized viewer and stranger. Distinct valid, unconfirmed, changed ETag, wrong-purpose, pending, approved, rejected and appeal objects. | Try read before approval, one byte range on approved video, remove viewer permission and start fresh uncached requests at 59 and 61 seconds after issuance. Check immediate refusal of a replacement link and expiry of the original within its 60-second lifetime. Compare new-link refusal, expiry, cleanup versions and bounded retries. |
| Ranking and detectors | Use separate calibration and held-out sets. Group related frames and near duplicates before splitting. Preserve reviewer disagreement, languages, labels, sample counts, thresholds and configuration. | The [pilot grades](../../tests/postgres/fixtures/discover-pilot-grades.json) exercise mechanics. Only signed independent examples may qualify activation. Compare the separate criteria in [GAT-014](../brd/acceptance.md#independent-qualification-for-gat-014). |
| Durability | Controlled lag, duplicate delivery, reversed notifications, lost commit response, crash after claim, dropped broker acknowledgment, stale projection and backup before erasure. | Compare eligible source state with every derived index after replay. Prove zero duplicate effects and no access restoration. Reconcile with [outbox recovery](../PROTOBUF_INTERNAL_EVENTS.md). |

## Required surface variants

Record each tuple separately. Freeze minimum supported OS and browser policy with QA and product before sign-off. Until agreed, record actual builds used and leave the support claim open.

- Member and admin web each need light and dark, signed-out and populated states, desktop and compact widths, Chromium, Firefox and WebKit. Use 320 CSS px for reflow, 360 and 390 for phones, 768 for tablet and 1024 and 1440 for desktop. Check landscape, 200% text, 400% browser zoom at an appropriate starting width, system theme changes, reduced motion, keyboard, screen readers, high contrast and slow connectivity. Account for significant browser differences on real devices.
- Android and iPhone each need signed physical builds on the oldest supported and current OS, small and large displays, at least one constrained mid-range Android, both themes, 100% and 200% text or equivalent largest supported accessibility setting, system font changes while open, portrait lock during device rotation, phone interruption, camera or file permission denial, memory pressure, background return and expired credentials. Verify Android 16 KB compatibility and iPhone entitlements on the artifacts. Record TalkBack and VoiceOver speech manually in the approved lab.
- Run the core hire, apply, sharing, block, media, verify, session and deletion journeys web → Android, Android → iPhone and iPhone → web, reversing actor and origin for critical access checks. Staff review occurs in a separate session on both compact and desktop admin web.
- Run normal, offline-before-submit, drop-after-commit, slow response, reconnect and second-device change variants. Capture actual network parameters. No host-wide keyboard automation is needed.

## Exploratory charters and teardown

Give each explorer a goal and observer. Try to recover interrupted signup on a shared phone, find a job across scripts without revealing a home, review the oldest valid applicant under concurrent edits, stop sharing while navigating Back, finish a booking after blocking, hand off a disputed review across shifts, or recover a deleted member's backup without re-exposure. Record mission, build, participants, data, actions, elapsed time, unexpected behavior and next targeted case. Escalate any disclosure immediately.

At exit inventory created subjects, sessions, objects, derivatives, queue work, test notices, signed links and snapshots. Resolve test work, retire temporary staff, clear isolated browser profiles, verify normal deletion or documented fixture retention and reconcile outstanding holds. Release only resources created and owned by this run through their own cleanup procedures. Do not delete shared data, stop unrelated containers or attach unsanitized logs.
