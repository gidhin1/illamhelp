# IllamHelp business requirements document

**India • Pre-production • 22 December 2026 • Review base [b46ea7b](https://github.com/gidhin1/illamhelp/commit/b46ea7bb623eada8f141a86e9206c1114d549779) plus [local validation and recovery checks](docs/qa/local-results.md)**

**Decision requested.** Approve the scope and assign owners for a controlled launch. Hold public release until the [release gates](docs/brd/acceptance.md) pass. This is a requirements baseline for review. Product, legal, privacy, security, operations and engineering approvals are outstanding.

A household should be able to find someone for a specific job, decide whom to trust and finish the arrangement with a clear record of what happened. A worker should be able to find relevant openings without disclosing contact information to every visitor. Staff need enough evidence to resolve safety and identity issues while protecting private documents. The most consequential decisions concern who can accept work, where an exact address may appear, how abuse is handled and what survives account deletion.

## What needs attention first

The product implements the main hiring journey. Public use depends on resolving gaps in safety and language access.

| Risk at the reviewed baseline | Required outcome | Trace |
|---|---|---|
| Most screens and messages still rely on English. | Require all eleven interface languages on the same release candidate. Verify all 110 directions for reader-requested translation of permitted member text. Review the separate notice language requirements before collection. | [Language access](docs/brd/languages.md) |
| Additional trade requirements and signed-device qualification remain open. | Members may apply before verification. Require a current badge and staff-approved Government ID with cleared evidence at assignment and Start. Pause work if staff withdraw approval. | [APP-003 and APP-008](docs/brd/marketplace.md#applications-and-assignments) |
| Staff access to identity evidence and override permissions still need individual restrictions. | Restrict evidence by purpose, check its safety and currency, separate privileged decisions and minimize the returned data. | [Private verification](docs/brd/trust-operations.md#private-verification-and-profile-badges) |
| Free-form location, coordinates, public identity and optional telemetry can disclose more than the member expects. Account cleanup removes audit records that policy asks to preserve. | Approve and enforce a field-by-field disclosure and retention schedule, including after blocking, deletion and restore. | [Information lifecycle](docs/brd/governance.md#information-lifecycle) and [personal data and processor register](docs/privacy/README.md) |
| Registration, credential storage and recovery differ by entry point. Hosted providers, signed devices and a production environment still need evidence. | Retain password access with consistent identity assurance. Prove real recovery and logout on each supported client. | [Session boundaries](docs/brd/membership.md#sign-in-recovery-and-session-boundaries) and [promotion](docs/brd/service-quality.md#quality-assurance-and-promotion) |
| Draft contact details, missing reporting tools and unresolved operating duties leave members without dependable redress. | Identify the operator, staff a working safety channel and determine the rules for direct payments and worker participation before real bookings. | [India operating requirements](docs/brd/governance.md#indian-operating-requirements) and [support](docs/brd/trust-operations.md#safety-reports-and-human-support) |

## How to use this BRD

This document and the linked annexes form one specification. Business owners can read this page and the release gates. Designers, engineers, reviewers and testers should follow the relevant row into the detailed rules, interface inventory and acceptance cases.

| Section | What it governs |
|---|---|
| [Membership and account lifecycle](docs/brd/membership.md) | Registration, authentication, onboarding, profiles, member home, alerts, settings, help, legal acceptance, analytics and deletion |
| [Marketplace and relationships](docs/brd/marketplace.md) | Discovery, eligibility, ranking, job posting, applications, booking, feedback, People, connection and contact rules |
| [Trust and staff operations](docs/brd/trust-operations.md) | Media, evidence, private identity checks, moderation, review queues, appeals, staff decisions and audit |
| [Screen and action inventory](docs/brd/screens.md) | Member and staff navigation, forms, actions, tables, dialogs and client-specific behavior |
| [Interfaces and data dictionary](docs/brd/contracts.md) | Request and response boundaries, RPCs, events, records, relationships and stored states |
| [Service quality and engineering](docs/brd/service-quality.md) | Experience, inclusion, compatibility, capacity, resilience, reliability, operations, security engineering and delivery |
| [Information governance and standards](docs/brd/governance.md) | Data classes, decision rights, retention, India applicability checks, platform obligations, standards and assurance |
| [Language access at launch](docs/brd/languages.md) | Mandatory English and ten Indian languages, source coverage, notices and independent review |
| [Acceptance, traceability and rollout](docs/brd/acceptance.md) | Business outcomes mapped to tests and gaps, negative cases, release evidence, ownership and transition |

### Reading status and priority

| State | Interpretation |
|---|---|
| **Built** | Current source contains the described capability. The scope may be limited to a specific role, path, client or configuration. Release evidence is assessed separately. |
| **Partial** | A material path, guarantee, integration, policy check or qualification is missing. The text states the gap or references the gate. |
| **Required** | A mandatory project rule or proposed baseline control to implement or substantiate. Proposed additions require approval. |
| **Decision** | Business, legal or operational judgment is outstanding. The owner and consequence are identified below. |
| **Future** | Conditional scope. It enters committed delivery only after a business case, design, controls and acceptance criteria are approved. |

Requirement IDs are stable references. The release register sets priority. **P0** blocks the affected launch, **P1** is required before expanding the affected capability or market, and **P2** requires a separate investment decision. A disabled optional provider or detector blocks its own activation. A problem in a shared privacy, authorization, identity or safety path blocks every surface using it. A passing test establishes only what it exercised.

**Evidence precedence.** Owner decisions and [project rules](AGENTS.md) govern scope. [Product rules](docs/PROJECT_RULES.md), [privacy policy requirements](docs/PII_CONSENT_POLICY.md), [media rules](docs/MEDIA_MODERATION_POLICY.md) and [UI standards](docs/UI_STANDARD.md) define intended conduct. Routes, handlers, database constraints and clients describe current behavior. Recorded local tests are historical observations. Where these disagree, preserve the requirement and expose the difference for correction. Legal applicability and launch readiness require separate evidence.

## Business scope

IllamHelp serves the Indian household-services market. Members can be hiring, seeking work or doing both at different times. Ownership of a specific job, application, relationship or record determines permitted actions. One account may act in either capacity across different jobs. A person cannot hire themselves. Staff act under dedicated privileges. India-wide product scope permits staged city or partner launches. The business must decide where enough households, workers and support exist for a usable first market.

**Value exchange.** A household describes a need and reviews applications. A worker supplies professional information, may submit verification evidence and can choose to apply. Both manage introductions and individual contact fields. The platform coordinates work and records separate payment acknowledgements. The household and worker arrange settlement outside the product. The operator supplies account service, discovery, access control, review and response. A verification signal must explain what was checked. It cannot guarantee skill, employment, insurance, payment or personal safety.

### Operating assumptions to test

| Assumption | Early warning | Required response |
|---|---|---|
| The first service area will have enough willing workers and genuine household demand at the same time. | Eligible searches are empty, jobs age without applicants or a few workers capture most assignments. | Product measures matched supply by area and trade. Narrow recruitment or improve coverage before promoting the market. Never seed public results with invented jobs, unselected services or inaccessible listings. |
| People can agree the work and price safely outside the product. | Reports of deposits, false payment claims, different terms, no-shows or bookings stranded before closure increase. | Support records the dispute separately from payment status. Explain what the platform can verify. Escalate repeated abuse and reassess DEC-009 before charging, collecting or expanding. |
| Users can safely share a device and have intermittent internet access. | Forms are abandoned, uploads repeat, or the next user sees a previous account's history. | Preserve recoverable intent only for its owner. Provide bounded retries, clear exit and cross-account isolation. A confirmed disclosure triggers incident response. |
| Human verification and moderation can keep pace. | The oldest open case, rate of reversals, unsupported-language cases or after-hours queue exceeds an approved limit. | Reassign trained reviewers or cap intake. Maintain privacy and safety checks through the backlog. Never publish by timeout. |
| A trial is affordable without assuming transaction revenue. | Cost per successful match, transfer volume or handling time exceeds the approved budget. | Finance separates fixed cost from per-case cost. Use actual paid invoices and staffed hours. Reassess the business case before increasing admission. |

Product owns the pilot scorecard. Group results by service area, trade, client and period using the approved privacy minimum. Define a successful match as one eligible assigned job for this calculation. Track completed and closed work separately. Include unsuccessful intake and support costs in the numerator. Finance must document the funding source and runway for the approved cohort. Record unavailable values as unknown.

### Business outcomes and measures

These are proposed operating definitions. Use eligible, deduplicated, non-test records. Count each job once per cohort, label observation periods and suppress identifying small groups. Use aggregate first-party operational data under an approved purpose. Optional analytics requires its own choice. Define a baseline and approve numerical business targets before recruiting a cohort. Marketing claims require measured results.

| ID | Business requirement | Acceptance measure and accountable role |
|---|---|---|
| BUS-001 | A household can find an eligible worker for a genuine need. | Product reports the share of eligible posted jobs receiving at least one eligible application within 24 hours, and median and p90 time to first application. Keep unfilled jobs in the denominator. |
| BUS-002 | Workers can discover and pursue appropriate work, including newcomers. | Product compares empty-result rate, eligible results in the first five, distinct workers receiving an assignment and time to first assignment by market, trade, language and tenure. Compare exposure against eligible supply. |
| BUS-003 | Each assignment has one accountable provider and a traceable outcome. | Operations reconciles assigned jobs against accepted applications. Zero double assignments and unauthorized transitions. Report assignment rate per posted cohort, closures per assigned cohort, cancellations by step and unresolved age. |
| BUS-004 | Members control their contacts, location, visibility, media and account. | Privacy requires zero unauthorized disclosures, zero successful reads against revoked permissions on the next policy decision, and demonstrable cleanup. Account for issued media links separately. |
| BUS-005 | Staff make timely, reviewable safety decisions. | Trust lead tracks incoming cases, oldest pending age, p95 decision time, sampled errors, appeal volume and reversals by reason. Review every unintended disclosure and mistaken verification. |
| BUS-006 | Members can complete essential tasks across supported devices and connectivity conditions. | Experience lead measures successful registration, posting, applying, sharing, revocation and deletion per attempt, split by surface, device class and failure reason. Include assisted-technology trials. |
| BUS-007 | The operator can run and recover the service within an approved budget. | Platform lead records cost per 1,000 completed journeys and per uploaded video minute, peak success and error rate, recovery time and possible data loss. Finance reconciles provider invoices and staff time. |
| BUS-008 | A member can obtain human help and challenge a harmful outcome. | Support tracks acknowledgment, disposition and recurrence by issue class. A complaint about staff must reach an independent decision-maker. |
| BUS-009 | The operator can demonstrate the rules in force and honor an account exit. | Privacy lead reconstructs policy receipts, authorization decisions, retention authority and erasure status for a sampled subject without exposing another person's information. |

For each rate publish numerator, denominator, dates, geography, channel, exclusions and sample size. Use a mature cohort for each outcome. Report incomplete follow-up and measurement opt-outs separately from failures. Zero eligible observations yields “insufficient data”. A business increase cannot offset a safety regression. Maintain distinct counts for users, journeys, requests, durable changes and media bytes. A payment acknowledgment is unsuitable as a bank settlement or revenue measure.

### Stakeholders and decision rights

| Party | Needs and authority | Boundary |
|---|---|---|
| Visitor / applicant for membership | Understand the service, policies, help and deletion route. Create or recover an account. | Public landing examples are illustrative. A public job audience still requires the applicable member access checks. |
| Household / poster / seeker | Set the audience, describe work, compare applicants, select one, confirm completion and record payment sent. | Cannot disclose someone else's contact details, override a block or claim a payment was received on a worker's behalf. |
| Worker / applicant / provider | Choose offered services and area, manage evidence, discover, apply, withdraw and act on assigned work. | No self-application, unilateral assignment or repeated application after a final disposition. |
| Profile owner and recipient | Ask for a specific contact field and purpose, make an informed decision, inspect current access and stop sharing. | Mutual connection, field permission, legal acceptance, analytics choice and media access are separate decisions. |
| Support, reviewer and administrator | Resolve cases, review evidence, correct mistakes and account for privileged operations. | Current staff roles overlap. Target role boundaries and exceptional access require authorization, logging and independent review. |
| Product owner / local operations | Own eligibility, market entry, permitted services, economic rules, service promises, launch and suspension decisions. | Market expansion requires supply, demand, staffed support and cost evidence. |
| Privacy, legal and security owners | Determine applicable duties, processor terms, rights handling, incident escalation and acceptable residual risk. | Investigations require documented scope. Mandatory controls cannot be waived by growth targets. |
| Engineering, QA and on-call operations | Own implementation, regression proof, controlled delivery, backups, failure response and reconciliation. | Synthetic data belongs in isolated environments. No production access follows automatically from development access. |
| Partners and vendors | Identity, store distribution, email, hosting, storage and optional measurement are governed dependencies. | A partner relationship confers no member-data access. Any partner console, portfolio tenancy or bulk roster import needs separately approved rules. |

### Who may see or decide what

This table sets the intended minimum permissions. A cell describes only the named resource. The detailed registers identify paths where implementation differs. Evaluate all conditions again at the time of use. Staff access always requires its own authorization, case purpose and audit.

| Resource or decision | Owner or initiator | Other members | Authorized staff |
|---|---|---|---|
| Open job | Poster creates, chooses audience and can cancel. | Signed-in viewers must pass audience and block checks. Discover additionally excludes the viewer's own and previously applied jobs. | Access only to the extent needed for a permitted case. |
| Application | Worker submits once and may withdraw while active. | Poster may review, reject or select. Other applicants cannot inspect it. | Investigate only within authorized scope. No routine assignment power. |
| Assigned job | Poster and selected worker each have defined next actions. | Participants keep job access after blocking. Other members lose the open listing. | Help resolve safety or process failures through an approved procedure. No fabricated payment acknowledgment. |
| Public identity and offered services | Member manages approved public information. | Eligible viewers see the allowed summary. Search and a badge confer no private data rights. | Apply evidence-backed changes within role. |
| Phone, alternate phone, email and full address | Data owner can grant a requested subset and revoke it. | An accepted connection needs an active, in-scope grant and a current policy check. A booking alone grants no field. | No blanket access. Exceptional access needs the safeguards in SAF-005. |
| Approved profile or job media | Owner submits and can inspect status. | Profile samples require an accepted connection. Job playback requires current permission. Preserve assigned job records while resolving the separate post-block media rule in MED-012. | Review only with case authority and safe-file evidence. |
| Document, risk note and moderation evidence | Subject can inspect the permitted submission and member-safe outcome. | No access to another person's evidence. | Separate identity review, content review, audit and appeal duties. |
| Alerts, account settings and deletion | Recipient or subject manages their own records. | No access. A shared job gives each party a separate view. | Assist under the rights or investigation process. No impersonation by default. |

## End-to-end operating model

| Journey | Trigger, handoffs and end condition | Recovery or exception |
|---|---|---|
| Join and return | Visitor registers or authenticates → accepted policies and required profile established → member can act → renew or sign out. | Incomplete onboarding, duplicate identifiers, missing email, provider cancellation and expired sessions must give a safe recovery path. Preserve prior work through retries. |
| Hire | Member posts → eligible members discover → poster reviews applications → one applicant assigned → provider starts → poster confirms work and marks payment sent → provider acknowledges receipt → poster closes. | An owner can revoke an eligible early assignment or a participant can cancel under the booking rules. An unresolved payment or unreachable counterparty needs a human resolution path. |
| Find work | Worker specifies intent → sees authorized jobs → opens details → applies → follows personal application and assignment. | Stale pages, deleted inventory, changed blocks and concurrent assignment must be rechecked on the server. Rejection and withdrawal are final for that job. |
| Introduce and share | Find a person → issue invitation → mutual acceptance → request selected contact fields for a purpose → owner chooses fields → read while authorized → expire or revoke. | A block hides each party's public jobs and prevents new applications. Existing assigned participants retain job access. Before a contact replacement or removal the owner reviews the affected recipients. Existing permissions continue. Changing the sharing purpose requires a new request. |
| Prove identity or work | Upload privately → validate bytes → route by purpose → authorized human decision → safe outcome and audit. | Hold uncertain media privately. Never apply public contact-content rules to identity documents. Separate technical safety from publication and reviewer access. A rejected verification needs [applicant-visible feedback](docs/brd/trust-operations.md#private-verification-and-profile-badges). Retrying a saved badge setting must preserve the original change history. |
| Get help or leave | Receive an alert, report an issue, read help or request deletion → investigate or resolve active commitments → confirm action → track completion. | Escalate safety cases immediately. A stale device, copied link, event replay or restored backup must not reinstate access. Previously issued playback links expire within the agreed 60-second window. |

### Business rules that override convenience

1. **Respect the current audience everywhere.** The same actor, role, purpose, action and resource under the same current conditions must yield the same authorization decision across lists, direct links, activity, alerts, search indexes, cached pages, staff tools and media. Do not interpret a high match score as permission.
2. **Make a single decision durable.** A retry can report the current result. It cannot duplicate an application, change the winner, resurrect a revoked grant or send another outcome notification. Distinguish a lost response from a rejected request.
3. **Separate identity, service eligibility and quality.** Verified email, an approved identity document, an accepted assignment, an acknowledged payment and a rating each prove different things. Product text must specify the actual claim.
4. **Minimize disclosure.** Keep private contact fields masked until authorized. Detect or prevent disclosure through descriptions, applicant messages, free-text location, thumbnails, metadata, video audio, staff notes, analytics and error reports.
5. **Give each consequential action an owner and an exit.** Clarify who acts next, when an action expires, how to correct a mistake, and who handles a deadlock. Require reasons for privileged changes and preserve authorized evidence for its approved lifetime.
6. **Respect the pre-production contract.** Maintain one current product and fresh-install schema across every affected surface, fixture, test and document. Use unnumbered first-party interfaces. Use existing deployment tooling. Only an explicit owner launch announcement changes that rule. No database deletion is authorized by this BRD.

## Scope of delivery

**Baseline.** Desktop and mobile member web, native Android and iPhone, responsive staff web, Spring API, media RPCs, private object transfer, data, policy checks, asynchronous work, observability, customer operations and recovery are in scope. Core password access must remain available. The current UI stack is MUI on the web and React Native Paper on mobile with shared design tokens. The [source inventory](docs/brd/contracts.md) maps code boundaries to business flows.

**Staff review and file safety.** Require clean bytes and a traceable, metadata-free review copy for publication. Keep identity evidence private. Require full staff queue counts, searchable history beyond the first 100 results, and recoverable processing batches of at most 20. See [trust operations](docs/brd/trust-operations.md) and [local verification](docs/qa/local-results.md). Separate role assignments, detector qualification and response coverage remain launch requirements.

**Language access.** English, Hindi, Bengali, Marathi, Telugu, Tamil, Gujarati, Urdu, Kannada, Odia and Malayalam are required for launch across member and staff clients, hosted identity, help and support. Members choose whether to translate eligible text and retain access to the original. Discussions and personal recommendations require their own activation decisions. When enabled, qualify their language coverage, including recommendation reasons and approved voice transcripts. Never generate replacement voices.

**Conditional release.** Enable Google, Facebook, Apple, optional analytics, alternative search, Recommended ranking and automated content decisions only when each affected gate passes. A scanner may already make defined technical decisions. Unqualified policy automation cannot publish or reject. Staff-operated moderation and a working verification process remain necessary.

**Future business capabilities.** The table captures product intent and conditions for reconsideration. No commercial obligation or delivery date follows from this list.

| ID | Future capability | Decision and minimum proof before enabling |
|---|---|---|
| FUT-001 | Quotes, price agreement, schedules and rescheduling | Define INR amounts, inclusions, travel, deadlines and tax display. Both parties must see and accept the same terms. Replacing an offer invalidates stale acceptance. |
| FUT-002 | In-product messages or calls | Define who may initiate, anti-harassment controls, attachment moderation, block semantics, notification privacy, retention and report preservation. Prove a revoked participant cannot initiate new contact. |
| FUT-003 | Payment collection, commissions, payouts, refunds and reconciliation | Finance and counsel approve the collection model, partner, identity, tax and dispute duties. Require authenticated settlement events, duplicate protection, ledger reconciliation, partial refunds, failed payouts and chargeback handling. Reconcile every rupee before making collection claims. |
| FUT-004 | Reviews and reputation | Define eligible completed states and who reviews whom. Enforce one eligible review per rule, prevent self-review and retaliation, support correction and appeal, and recalculate aggregates after removal. Existing rating fields alone cannot establish a review process. |
| FUT-005 | Structured disputes and compensation | Keep a staffed baseline complaint channel. Before adding adjudication define evidence, response deadlines, independent appeal, finality, payout implications and handling of unresolved bookings. |
| FUT-006 | Editorial publishing, campaigns and referrals | Define authorship, review, expiry, audience, sponsorship disclosure and opt-out. No unreviewed campaign may affect matching or imply an endorsement. |
| FUT-007 | Languages beyond the eleven required at launch, voice, learned ranking and advanced automation | Approve supported languages and scripts, representative evaluation, cost and quality thresholds. Test mixed scripts, corrections, fairness, safe failure and manual override. |
| FUT-008 | Insurance, dynamic pricing, expansion outside India or partner tenancy | Each needs a separate jurisdiction, liability, access and commercial review. Prove tenant separation and export/deletion handling before adding enterprise operators. |

## Open decisions and assumptions

The following owners are roles to assign. No decision, staffing level, buyer, spend or legal identity is presumed. Record approver, date, scope, evidence and superseded text for every resolution.

| ID | Owner and timing | Decision required | Interim boundary |
|---|---|---|---|
| DEC-001 | Sponsor and counsel, before real data | Operating entity, ownership of source and assets, registered address, grievance officer, state coverage and legal notices | Replace draft details and verify working channels before inviting members. |
| DEC-002 | Product and operations, before pilot | First markets, services, staffing for all eleven languages, age and eligibility, high-risk trade checks, provider supply, route for cancellations and unresponsive parties | Publish a limited approved service catalogue and escalation coverage. Avoid a child-accessible launch without an approved safeguard model. |
| DEC-003 | Trust lead and counsel, before assignment | Required documents per trade, who can inspect them, evidence age, re-verification, withdrawal of approval and active-job consequences | Owner decision, 29 December 2026. Allow Apply before verification. All jobs require a current badge plus approved Government ID with cleared evidence at assignment and Start. Withdrawal pauses further progress for fresh staff review. Keep reporting and permitted cancellation available. Define extra trade checks separately. |
| DEC-004 | Privacy and product, before discovery | Allowed public name, area catalogue coverage, listing duration, contact request expiry and media access between blocked participants on an assigned job | Preserve participant access to the job. Apply the current policy restriction on new media links between the blocked parties until resolved. Publish only a recognized city or area. Match geographic queries against its approximate centre. Only the owner can see coordinates. An assigned worker can read the exact job address only with separate permission for the current booking. See JOB-004. |
| DEC-005 | Privacy and legal, before collection | Purposes, accessible notice languages and delivery, processor locations, analytics consent, retention per class, exceptions, legal holds and deletion evidence | Keep optional collection off until governed. Resolve audit-versus-deletion behavior before claiming immutable retention. |
| DEC-006 | Product and engineering, before external sign-in | Supported providers, verified email policy across entry points, account-link proof, lost access and provider revocation | Retain password access. On 28 December 2026 the owner required verified email before every member action. No pre-launch exemptions. Apply equivalent assurance to each provider. Provider selection, linking, loss of access and revocation still need decisions. |
| DEC-007 | Operations, before accepting uploads | Review coverage, queues, escalation deadlines, staffing, decision quality, abuse handling and appeals | Staff decisions under current policy. Keep content private if required safety evidence is missing. |
| DEC-008 | Product and platform, before load qualification | Launch peak mix, geography, retention volume, realistic devices, service budgets, tolerated downtime and loss, financial cap | Local performance figures establish reproducibility only. Approve capacity and recovery objectives before promotion. |
| DEC-009 | Finance, counsel and sponsor, before the first real booking | Free service, fees, partner subsidy or payment handling, worker classification, invoicing, reporting and tax responsibilities under IND-010 and IND-011 | Evaluate direct household-to-worker payment even if IllamHelp charges nothing. Existing status acknowledgments do not establish settlement or commission. |
| DEC-010 | Product and QA, before expanding discovery | Relevance labels, language cohorts, test duration, eligible traffic, benefit and harm thresholds | Use measured, authorized chronological behavior. Gate ranking and model changes independently. |
| DEC-011 | Engineering and release owner, before distribution | Permanent app IDs, account ownership, signing custody, target devices, support lifetime and emergency withdrawal process | Keep production signing material and identities outside source and demo builds. |
| DEC-012 | Trust and security, before granting staff access | Confirm access owners, step-up, periodic review and any emergency process | Staff may read a redacted timeline. Grant moderation, verification, supervisor assignment and manual badge changes separately. Each verifier needs a case assigned by another authorised person. Keep exceptional disclosure disabled. |

## Acceptance and change control

**Terminology.** The poster is the job owner, also called the seeker in storage. The worker is the applicant or provider. A booking is the assignment and subsequent states of the same job. A connection permits someone to ask for a contact field. A grant permits a defined disclosure. A policy receipt records which notice the member accepted. An upload ticket permits a transfer. A moderation decision determines whether a file can enter an eligible audience. A playback link permits a time-limited read. An audit event records an action, while an alert communicates a member-safe result.

The [architecture](docs/ARCHITECTURE.md) and [product scope](docs/PROJECT_SCOPE.md) describe implementation boundaries. The [scaling](docs/SCALING.md), [identity](docs/IDENTITY.md) and [search and moderation](docs/SEARCH_MODERATION.md) guides record current operations, local evidence and outstanding qualification work. Review their outstanding checks against the gates whenever the target environment changes.

The [release register](docs/brd/acceptance.md) records the risks that prevent sign-off. Attach a test or inspection reference to each changed requirement. Amend the relevant annex, data rules, affected screens, tests and operational guidance together. Where a law, policy or store rule changes, assess applicability and record the change before the next affected release. Preserve earlier approvals in repository history. Use commit and deployment identities for evidence.

Approval requires the product owner to confirm scope and unresolved business choices, counsel and privacy to sign the applicability and retention record, trust operations to demonstrate review and escalation coverage, engineering and security to close technical gates, and QA and platform operations to demonstrate recovery and supported client journeys. The sponsor records the final launch decision and can stop expansion when a guardrail fails.
