# Personal data and processor register

**India · 20 December 2026 · Pre-production · Owner role: Data protection**

[Business decisions](../../BUSINESS_REQUIREMENTS.md) · [Information lifecycle](../brd/governance.md#information-lifecycle) · [Test instructions](../qa/automation.md#personal-data-and-processors) · [Local results](../qa/local-results.md)

**Hold first collection.** Use synthetic fixtures. Real collection needs the operator and accountable contacts under DEC-001, privacy decisions under DEC-005 and independent gate review. This source review cannot establish a deployed country, a supplier commitment, a person’s consent or enforcement of a deletion deadline.

## Trace a field

| Register | How to use it |
|---|---|
| [Fields](fields.csv) | Match `surface + record + field` to one primary `class_id`. The [contract inventory](../brd/contracts.md) links to declarations. |
| [Classes](classes.csv) | Join by `id` to read the purpose, proposed authority, origin, permitted recipients, logical location, responsible roles and lifecycle. Key and access-log columns assign required custody and evidence. Confirm actual key IDs and audit coverage in a restricted deployment review. |
| [Additional copies](copies.csv) | Inspect storage, transport, derived and temporary values outside the five declaration sets. Trace `processor` and `class_id` to their records. Review free text, embedded fields, third-party SDKs and runtime configuration manually on every change. |
| [Processing boundaries](processors.csv) | Filter the space-separated `classes` by exact ID. Resolve each candidate against its narrower role and [exit evidence](processor-exit.md). Record deployed storage, processing, onward transfers, support and recovery countries separately. A class match grants no access. |
| [Obligations](obligations.csv) and [approvals](controls.csv) | Review by proposed processing date and actual legal role. Record evidence for every applicable duty, or a signed explanation for exclusions. Retain originals outside the repository. |

The source check compares 236 table columns, 10 view outputs, 363 documented HTTP record fields, 129 media RPC fields and nine event fields. It covers the registered shapes, including unused declarations. Check new service-only DTOs, headers, query strings, JSON members, file contents, metadata, logging and external sinks separately. A new nested key can change disclosure even when its container name stays the same.

For example, trace `sql.profiles` contact fields through `contact`, the requesting member, `access-request`, `grant`, the OPA decision and the authorized profile read. A staff timeline can contain purpose and field names. It conveys no entitlement to the actual phone number. Verify a denial after a block, remove stale client values and repeat after restore. See the [sharing policy](../PII_CONSENT_POLICY.md).

Apply all restrictions from the subject, parent, purpose and contained data. A document in a shared media table still follows `verification` through upload, signing, technical validation, preview, decision, appeal, logs, backup and destruction. A job-media reviewer must never receive identity evidence. Keep extracted contact details, raw speech, recovery links and original bytes out of logs, analytics and notices. Treat masks, pseudonyms, hashes and opaque IDs as linkable. Reclassify `operational` output if context can identify someone.

## Authority decisions

These codes identify the justification to seek from counsel and the purpose owner. Until approved, none authorizes real processing. Determine the operator, people affected, necessity, precise fields, notice and language, proof of consent and withdrawal or the specific applicable statutory provision. Never infer a general permission from a product action, terms acceptance or business convenience.

| Code | Proposed authority to assess and boundary |
|---|---|
| `enrol`, `login` | Member-requested account and authentication. Assess specific voluntary provision under section 7(a) where every condition holds or obtain valid purpose-specific consent. Apply separate credential safeguards and provider disclosure checks. |
| `listing`, `nearby`, `market`, `notice` | Document requested listing, matched search, application or booking purpose and necessary delivery. Obtain distinct permission for optional discovery or precise location. Reassess any public or secondary use. |
| `relationship`, `sharing` | Explicit invitation or block action, then a separate affirmative field, purpose and recipient decision. A connection alone cannot authorize disclosure. |
| `upload`, `safety`, `verify` | Obtain informed permission for the specific audience and review. Identify any required safety processing separately. Approve identity evidence type, alternatives and deletion before requesting it. |
| `receipt`, `rights`, `security` | Identify the exact compliance duty, claimant authority, incident or lawful order, and the evidence needed. Seek a separate lawful ground for discretionary prevention or monitoring. |
| `replay`, `recovery` | Limit copies to the authorized source purpose and necessary resilience. Recheck every recipient and expiry before redisclosure. |
| `optional`, `preference` | Separate affirmative analytics choice, default off. A theme preference never authorizes measurement. Treat damaged or missing receipts as off. A native withdrawal marker contains no account data and takes precedence over a saved grant. Verify vendor erasure on withdrawal. |
| `delivery`, `control` | Approve workforce and supplier processing separately. Allow only synthetic product fixtures and genuinely non-identifying operational data. |

## Retention, hold and restore

Use the [profile key and restore procedure](profile-keys.md) for contact rotation. Treat edit and review tokens as private concurrency controls. Keep them and sharing cursors out of telemetry, support evidence, URLs in logs and reusable caches. The sharing preview accepts field names and a continuation only. Its member identifiers and field associations follow grant access rules.

The class trigger begins disposal review. Security-sensitive state can expire sooner. The minimum and maximum columns accept paired, approved whole-day bounds for a uniform class. Split classes where clocks, purposes or legal periods differ. Preserve exact calendar and sub-day rules in the signed schedule and enforcement tests. `pending` means no approved duration, including for technical copies with a known TTL. `n/a` is reserved for non-personal controls. Queue expiry, link validity, browser cookie age and inactivity limits cannot approve retention.

* `case` requires a restricted case reference, competent authority, reason, specific fields, review date and release trigger. `isolated` also requires a separately controlled evidence copy with logged access. `never` prevents a hold from retaining or reactivating working credentials, sharing or caches. Preserve only legally required proof separately. On release, rerun disposition and verify all downstream results.
* `discard` drops ephemeral data on restore. `rebuild` recreates derivatives from reconciled sources. `reconcile` keeps restored services isolated until later deletions, withdrawals, blocks, expiries, corrected values and active holds are replayed. Test a denied read and a permitted control before reconnecting consumers.
* [Current erasure](../../api-java/src/main/java/com/illamhelp/api/auth/AccountDeletionRepository.java) retains a subject hash and removes actor or target audit rows. Resolve lawful preservation before launch. Check peer inboxes, cascaded bookings, staged copies, all object versions, search fences, published streams, processor copies and restored devices independently. A completed database checkpoint cannot certify external erasure.

## India review calendar

Dates are Indian civil dates. `starts` determines when a review enters scope. Earlier protections stay in the checklist until documented reassessment. `reviewed` records the source check, independent of legal approval. Recheck amendments, orders, thresholds and corrigenda at each boundary, before actual collection, on vendor or purpose change and before launch. The launch date remains undecided.

* **transition and incident.** Review [IT Act section 43A and SPDI safeguards](https://meity.gov.in/sites/upload_files/dit/files/GSR313E_10511%281%29.pdf), including credential handling, disclosure and equivalent protection for transfers. Verify [CERT-In directions and extensions](https://www.cert-in.org.in/Directions70B.jsp) independently. The baseline uses the general 60-day commencement after 28 April 2022. Check the applicable entity and incident type.
* **publication and enforcement.** [G.S.R. 843(E)](https://www.meity.gov.in/static/uploads/2025/11/c56ceae6c383460ca69577428d36828b.pdf) allocates the [Act](https://www.indiacode.nic.in/bitstream/123456789/22037/1/a2023-22.pdf) provisions. Use 13 November 2025 for the first phase. Sections 36 and 37 are expressly in paragraph (c). Reassess the IT Act transition under section 44(2) in the final phase.
* **manager.** The [Ministry’s commencement confirmation](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2336151&lang=1&reg=3) gives 13 November 2026 for the registration framework and 13 May 2027 for key substantive provisions. The Ministry posting dates and the dates of effect differ.
* **rules and order.** Apply the [notified Rules](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf) with [G.S.R. 892(E)](https://www.meity.gov.in/static/uploads/2025/12/3c7ebbae0e5456f493f486e6845df86b.pdf) correcting the Gazette reference and other wording. Include [S.O. 5458(E)](https://www.meity.gov.in/static/uploads/2026/10/daf495a7b5798a3dfa72a944b51fc176.pdf) for sections 9 and 10 on consent and data audit. Review rules 6 and 8 separately, including rule 8(3) and the Seventh Schedule. Obtain a record-specific decision before assigning any one-year period.

## Evidence handoff

Run the [checks](../qa/automation.md#personal-data-and-processors), [rights and breach exercises](drills.md) and [supplier termination rehearsal](processor-exit.md). Replace `pending` in controls only with an opaque `evidence-` reference to an independently verified, current, signed record. The restricted record must bind the release, environment, purposes, processing dates, reviewer, supporting tests and next review. Never commit a signature, customer record, contract, live link or secret.

`internal` describes an observed first-party boundary. `unverified` requires investigation. Use `verified` only after approval and `disabled` only for excluded non-core paths with tested isolation. Record exclusions under the processors control. Reset affected controls on every material change. The checker examines metadata, cannot verify signatures, and makes no runtime changes. GAT-001 and GAT-008 remain independent decisions.
