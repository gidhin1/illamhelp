# IllamHelp master test plan

**India · Pre-production · 29 December 2026 · Test design for review**

The baseline is the [business requirements](BUSINESS_REQUIREMENTS.md) and nine annexes in this checkout, including the [personal data register and collection checks](docs/privacy/README.md). The objective is to establish whether an eligible person can find work, hire, share private information, obtain help and leave safely on every supported client. A second objective is to prove that staff can operate, contain failures and recover the service at the agreed cost and load.

**Release assessment remains on hold.** The catalogue maps 708 test designs to 453 BRD identifiers, including 385 detailed rows, nine outcomes, twelve decisions, eight future opportunities, sixteen gates and 23 integrated scenarios. One row can have several execution variants. A mapped requirement establishes design coverage. It does not prove that the software meets it. See the [dated run record](docs/qa/local-results.md) for the limited checks actually performed.

## Start here

| Need | Artifact |
|---|---|
| Find every case for a requirement, its source, gate, owner and standard | [Requirements traceability matrix](docs/qa/traceability.csv) |
| Look up a standard or Indian operating requirement and all linked cases | [Reverse standards matrix](docs/qa/standards.csv) and [standards and policy interpretation](docs/qa/assurance.md) |
| Select test environments, roles, synthetic data and device variants | [Fixture and environment handbook](docs/qa/fixtures.md) |
| Identify the working automation, CLI commands, CI scope and gaps | [Automation inventory](docs/qa/automation.md) |
| Start a run, file defects, review evidence or record a release decision | [Execution procedure and templates](docs/qa/execution.md) and [validation tool](scripts/qa_catalogue.py) |
| Manage a private cycle, import runner results and retest a defect | [QA workspace guide](docs/qa/workspace.md) and [local CLI](scripts/qa.py) |
| Decide whether to release | [BRD gate register](docs/brd/acceptance.md#release-register) and [acceptance challenges](docs/qa/cases/acceptance.md) |

### Case catalogue

Each case gives setup, data, procedure, observable outcome, stage, technique, applicable control and primary gate. Read the section preconditions and common variants before execution. IDs use the requirement as their middle segment. For example, TC-APP-008-A is a direct check of APP-008. A gate is a responsibility assignment, independent of the test's stage or defect severity.

| Register | Designs | Scope |
|---|---:|---|
| [Business](docs/qa/cases/business.md) | 29 | Outcome arithmetic, owner decisions, boundaries of eight unapproved capabilities |
| [Membership](docs/qa/cases/membership.md) | 84 | Identity, signup, recovery, profile, alerts, analytics, help and erasure |
| [Marketplace](docs/qa/cases/marketplace.md) | 91 | Jobs, search, ranking, service availability, bookings, relationships and consent |
| [Trust and staff](docs/qa/cases/trust-operations.md) | 85 | Quarantine, signed transfer, moderation, identity evidence, appeals, admin and safety |
| [Screens](docs/qa/cases/screens.md) | 94 | Every member and staff web page, both missing-page handlers, native destinations, dialogs and shared controls |
| [Contracts](docs/qa/cases/contracts.md) | 106 | 75 active HTTP operations, 11 media RPCs, four web handlers and 16 additional boundary and integration designs |
| [Engineering](docs/qa/cases/engineering.md) | 21 | Executable client regressions, fresh schema, integrity, failure, generated data and lifecycle exercises |
| [Quality](docs/qa/cases/service-quality.md) | 83 | UX, accessibility, load, resource use, availability, recovery, release and supply chain |
| [Governance](docs/qa/cases/governance.md) | 58 | Indian applicability, privacy, standards, safety and accountability |
| [Language access](docs/qa/cases/languages.md) | 18 | Source coverage, message contracts, independent review, notice access, eleven launch languages and 110 translation directions |
| [Acceptance](docs/qa/cases/acceptance.md) | 39 | 23 integrated business rehearsals and 16 independent release evidence challenges |

## Scope and authority

Test desktop and mobile member web, responsive admin, Android and iPhone, shared clients and tokens, the Spring service, REST, the shared gRPC-Web transport used by browser and mobile clients, direct gRPC service calls, policy, database, identity, storage, Redis, broker, background workers, optional search, mail, measurement, distribution and operational procedures. Follow [architecture](docs/ARCHITECTURE.md), [project rules](docs/PROJECT_RULES.md) and [repository constraints](AGENTS.md). One current contract applies throughout. Provision fresh data through normal Flyway and Helm or Compose setup. Do not reset an existing database, add historical backfills or invent old-client paths for testing.

For changes since [PR #39](https://github.com/gidhin1/illamhelp/pull/39), compare the [reviewed interfaces](docs/qa/interface-shapes.md) and run the [recovery cases](docs/qa/mutation-recovery.md). Track simultaneous submissions, lost replies and revoked access separately for each action. Exercise the direct storage upload separately from the five media write calls. Check [documentation exposure](docs/qa/cases/service-quality.md) on the packaged API and through staging ingress. Test verification feedback through the staff portal, the direct API and the member’s saved decision. Use the [local record](docs/qa/local-results.md) to identify the remaining release checks.

Source and existing tests describe observed behavior. The approved policy and owner decisions define the required result. Preserve discrepancies as defects. Where a decision is open, test the existing safe boundary and record the decision-dependent expectation as blocked. Keep optional providers, analytics, ranking modes, alternate search and policy automation behind their own activation evidence. For future scope verify absence of unsupported actions and claims. Payment processing, member-written ratings and reviews, chat and insurance are outside current scope. Staff review of media and verification requests remains in scope.

### Language coverage for launch

Challenge the [shared message contract](docs/language/messages.md) under GAT-010. Test sign-in, registration, navigation, Discover, job details, applications, bookings, alerts and account deletion with invalid resources, changed sources, mixed scripts and synthetic long or right-to-left text. Compare [isolated layouts](docs/language/messages.md#form-layout-checks) against ordinary English and inspect wrapping on both phones. Check member route titles and saved themes. Compare ranked cards with the [structured job contract](docs/language/messages.md#discover-and-job-details). Verify private shortlist boundaries, field-specific limits and recovery from changed instructions during confirmation. After real staff MFA, check navigation, queue counts, protected previews, decisions and contact history. Change the packaged instructions during confirmation and verify that no new decision is sent. Challenge mismatched member IDs on initial search and older pages. Exercise the narrow sidebar and verify that the last page control clears the bottom tabs. For every selected language compare integer counts with the build runtime, then repeat without device formatting APIs. Compare each private language review file against a separately recorded digest. Verify that changing a translation, source, formatter or issuer property breaks the comparison without affecting the app. Check both issuer packaging paths and the labels on fresh, isolated login and reset forms. Compare known and unknown account responses in the [local inbox rehearsal](docs/qa/automation.md#hosted-password-recovery). Verify one-use links and sign-in after the password change. Require separate evidence for the complete reviewed resources actually delivered by each client and identity provider. The pilot cannot qualify a language.

Run the [language cases](docs/qa/cases/languages.md) against the [eleven required languages](docs/brd/languages.md) on one candidate. Apply UXQ-010 under GAT-009 for launch, GAT-012 for signed distribution and GAT-015 for later expansion. Test each applicable screen and role at both web widths and on both phones in light and dark themes. Include hosted identity, prompts, assistive technologies, email and support. Exercise direct registration, member sign-in, staff MFA, interrupted sign-in, profile setup, authenticated return and sign-out. Remove and restore instructions during a pending access check. Require a fresh attempt and keep sign-out available to verified users. Match the session subject before opening the member workspace. Verify that stale instructions, mismatched policies or a replacement account cannot authorise submission. Repeat for enabled capabilities. A translated screen cannot establish search, moderation, support or translation quality.

Record results for all 110 directed pairs of distinct languages for reader-requested translation. Keep the original available and recheck access after an edit, block or deletion. Check approved transcripts only when discussions are enabled. Separately exercise the [notice and rights design](docs/privacy/language-access.md) under GAT-008. The 23-language target awaits counsel review. A menu language, a draft, a case mapping or a synthetic test cannot grant permission to collect data.

### Risk order

| Run first when affected | Failure to detect | Minimum discriminating check |
|---|---|---|
| Privacy and identity | Cross-account session, address exposure, contact resurrection or staff override leakage | UAT-002, UAT-011, UAT-014, UAT-016–018. Compare actual responses, audit, device cache and next read after change. |
| Physical safety and trust | Unverified assignment, unsafe document, public rejected upload, inaccessible complaint | UAT-007, UAT-012–014 and UAT-022. Change authority between display and commit. Deny unsafe previews even to staff. |
| Irreversible state | Two winners, ambiguous cancellation, lost acknowledged command, payment misrepresentation, erasure rollback | UAT-008–009 and UAT-018–021. Compare the confirmation with the committed job state, command receipt and resulting events. |
| Access to opportunities | Missing applicants, blocked pair discovered, biased results or broken continuation | UAT-004–007, UAT-010 and UAT-023. Compare to independent eligible IDs and judge language groups separately. |
| Operability | Loss of access on weak networks, incompatible signed apps, failed restore, overload or unseen queue growth | UAT-001–003, UAT-015 and UAT-020–022. Repeat with real handoffs, negative states and degraded service. |

Every row above is an entry point. Shared contract, authorization, design-token, schema, identity and audience changes require cross-surface regression. A local component pass cannot waive a higher-level check.

## Stages, entry criteria and accountability

Run the earliest useful stage as soon as its prerequisites exist. Repeat the affected later stages after any change to artifacts, policy, configuration, credentials, model, dataset or target environment.

| Stage | Entry and lead | Work and exit evidence |
|---|---|---|
| Review | Product, QA, privacy and engineering have the proposed change and affected IDs | Inspect acceptance language, rule conflicts, privacy classes, data flows, platform obligations, dependency inventory, threats and exclusions. Confirm testable outcomes, owner, approved fixtures and gate. Hold ambiguous consequential decisions. |
| Unit | Developer has deterministic examples and failure inputs | Verify pure logic, normalization, expiry, state transitions, retry classification, ranking, statistical bounds and property checks. Record assertion failures, seed and code coverage. Challenge safety predicates through controlled mutation. |
| Component | Component owner has a stable interface and controlled dependencies | Test rendering, validators, transport translation, storage failure, state cancellation, alert routing, focus and lifecycle. Test doubles are permitted at this layer. Supply isolated reproduction and interaction evidence. |
| Integration | API and data leads have disposable dependencies and a fresh schema | Validate contract, persistence, constraints, concurrency, retry boundaries, cache, authorization, identity, projections, object identity and redelivery. Supply actual state and failure-path proof. No required fixture skip. |
| System | QA has deployable web, staff, native preview and service stack | Smoke, sanity, full functional, negative, exploratory, cross-client and end-to-end regression. Execute both themes and the actor handoffs. Attach redacted outcomes and defect links. |
| Device | Mobile and accessibility leads have signed builds, approved devices and HTTPS | Exercise install, capture, playback, handoff, assistive technologies, offline recovery, deletion, association files and return from background. Supply separate real Android and iPhone results with device and OS. |
| Qualification | Platform, security, data and trust leads have frozen candidate, budget and representative inputs | Load, stress, soak, failover, resource efficiency, independent accessibility and security reviews, provider trials, model and search grades. Supply raw measurements, exclusions, worst run, uncertainty and stop-test record. |
| Acceptance | Business representatives and support have a stable release candidate | Run UAT-001–023 and pilot scorecard with both parties, independent staff and subject-rights cases. Supply expected versus actual, residual risks and owner decisions. |
| Operations | Platform, security, trust and release owners have a rehearsable isolated deployment | Commissioning, rotation, backup and restore, rollback, incident, shift handover and withdrawal exercises. Provide timed reconciliation, alert receipts, rollback point, restrictions and sign-off. Rehearse before promotion. |

### Execution cadence and test types

- **On each change** review contracts, run changed units and negative tests, typecheck and lint. Include reproducibility, static checks, secret and dependency scanning. On pull requests run the [existing CI jobs](.github/workflows/ci.yml) and require the independent checks described in the automation inventory. For workflow changes exercise both [repository visibility settings](docs/qa/automation.md#ci-scope-and-visibility) and verify artifact and publication restrictions. Use a fresh schema for persistence changes.
- **After each candidate deployment** smoke startup, readiness, member entry, authorized Discover and People, failed unauthorized read, a synthetic posting and session exit. Exercise staff MFA and a harmless private upload with an authorized test account on isolated environments. Stop on wrong origins, missing privacy controls or inconsistent state. Sanity-check the precise fix and previous failing evidence.
- **Scheduled regression proposal** run all enabled browser, service and integration partitions nightly in a test environment. Run contention, privacy-marker checks, representative real-device journeys and rotating exploratory sessions weekly. Apply release checks regardless of cadence. These are scheduling recommendations. No new schedule or deployment is activated.
- **Before release or wider exposure** run all in-scope cases and required variants, compare supported browser and native device results, independently review the control register and repeat signed-off capacity, fault, recovery and staged-stop exercises. Run on production-like isolated resources. Use internal store tracks for distribution proof.
- **After authorized launch only** use approved, low-impact, privacy-safe synthetic monitoring and read-only checks, release health and complaint trends. Observe errors, queue age, demand, grant revocation, duplicate outcomes, accessibility and cost against approved limits. Keep stress, fault injection, private fixtures and destructive cleanup out of live environments. Reverify controls after incidents and on changes to law or platform policy.

## Test design rules

1. Start from eligible, denied and boundary partitions. For optional values cover missing, null, blank, Unicode, zero, invalid and explicit removal. Use exact comparisons for identity, counts and permissions. Compare times with a controlled clock immediately before, at and after a cutoff.
2. Use state tables for each action. Cross role, prior state, current authority and resource identity. Include direct links, a second session, stale UI, simultaneous submissions, rollback, late completion and retries. For read models check exposure before and after catch-up. Never use another copy of the ranking algorithm as the only oracle.
3. Test safe failure as an outcome. A blocked action must leave the correct state, operator signal and member recovery route. An unavailable queue, number or search is distinct from an observed zero. Test against restored backups and cached copies as well as the live write path.
4. Exercise all relevant public/private and effective permission states. For shared risk paths run the full role and state matrix. Pairwise reduction is reserved for secondary cosmetic or device combinations after proving each critical journey on every supported platform. Keep every mandatory language, surface, theme and translation direction. Document selected pairs and exclusions.
5. Validate UI, API and storage separately. Browser journeys follow [UI-only rules](tests/playwright/AGENTS.md). Service and data tests inspect response bodies, durable objects and events independently outside those browser scripts. Compare using synthetic correlations.
6. Investigate beyond scripted cases. Time-box a 45-minute session per charter in the [fixture handbook](docs/qa/fixtures.md). Save reproduction steps, observations, unresolved questions and promoted regression IDs. An exploratory session adds evidence without replacing a named control.
7. Apply equivalent risk checks to every new language, provider, device class, supported trade and market. Use approved native-language reviewers for consequential terms, accessibility and policy labels. Record unsupported cohorts explicitly.

## Release decision

A selected scope needs all applicable P0 requirements, variants and negative cases passed with identifiable evidence. P1 controls precede the named expansion. P2 needs separate sponsorship. No unresolved critical or major defect, unexplained data mismatch, unqualified enabled detector or missing mandatory evidence may pass the affected gate. A skip, cancellation or flaky pass on retry needs investigation. An exclusion needs evidence of inapplicability or disablement and a named reviewer. Any mandatory safety or legal obligation takes precedence over aggregate pass rate.

Publish a decision per artifact and cohort. Product owns business scope, QA owns execution integrity, engineering owns remediation, security and privacy own their assessments, counsel and finance determine applicable obligations, trust and support own staff response, platform owns reliability, and the sponsor authorizes exposure. Follow the [evidence and stop procedure](docs/qa/execution.md) and [commissioning sequence](docs/brd/acceptance.md#commissioning-and-operating-handover). No public release, external submission, new processing authority or infrastructure change is authorized by this plan.
