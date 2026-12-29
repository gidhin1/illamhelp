# Media Moderation Policy

## Scope

This policy covers service photos and videos attached to jobs and member profiles, including portfolios, work evidence and before-and-after examples. [Trust operations](brd/trust-operations.md) tracks which controls are implemented and which still need release evidence.

Verification documents stay out of member galleries and ordinary moderation lists. File safety and duration checks apply. Public contact-overlay rules do not apply to identity evidence. Staff preview requires an active verification request for that owner and document. Only a verifier with an explicit duty and a current supervisor assignment can preview those documents. VER-004 and ADM-003 track remaining operational checks.

## Policy Principles

- Media must be relevant to domestic work/services.
- Media must be professional and safe.
- Job and profile media require a staff approval decision before member playback. Automated checks can reject confirmed technical violations. Detector scores currently provide evidence for staff review.
- Pending or rejected media stays private. Access to private verification documents follows the verification workflow.

## Allowed Content

- Work photos/videos showing household service execution
- Tools, equipment, and before/after service outcomes
- Professional profile visuals with clear service relevance

## Prohibited Content

- Sexual/explicit material
- Violence, abuse, hate, or harassment
- Political/religious propaganda unrelated to service
- Personal entertainment clips unrelated to work
- Contact-spam overlays (phone/email/social links to bypass platform)
- Illegal or unsafe activity demonstrations

## From upload to a decision

1. The API issues a 15-minute ticket for a file with a declared length and SHA-256. The member sends the bytes directly to private object storage. Completion checks the stored object and queues the work.
2. The scanner claims a PostgreSQL job with a lease and reads the quarantined bytes outside the transaction. It checks the lease and object identity again before committing. A confirmed malware signature, disallowed type or size, confirmed photo-format mismatch or verified source video over 60 seconds can cause a technical rejection. Duration requires both the source probe and bounded picture or sound decoding to exceed 60 seconds on the same clean upload. The owner receives one trim-and-reupload notice. Uncertain measurements follow the private retry path.
3. Configured tools can inspect photo dimensions, read text with English and Malayalam OCR, sample video frames, transcribe audio locally and return explicit-imagery evidence. Incomplete or ambiguous policy coverage goes to staff only after safe file processing. Transient scan failures are retried after 1, 5 and 30 minutes. Exhausted safety checks remain private on operational hold and retry every 30 minutes.
4. A reviewer checks the evidence and the applicable service-content rules. Member playback requires both approval and permission to see the job or profile. A detector pilot using synthetic media has begun. Held-out qualification is still required before expanding automatic decisions. [Detector qualification](SEARCH_MODERATION.md#detector-qualification)

## Media states

A ticket begins in `uploaded`. Confirmation sends an eligible job or profile item to `scanning`. A technical rejection ends in `rejected`. Items requiring staff review enter `human_review_pending`. A successful review request on an eligible rejection enters `appeal_pending`. An appeal must reserve capacity under the same owner lock as a new public upload. When all 64 slots are occupied, keep the rejection unchanged and allow retry later. Replaying an existing pending appeal requires no new slot. A staff decision records `approved` or `rejected`. The [schema](../infra/db/migrations/V0001__baseline.sql) also defines `ai_reviewed` and `appeal_resolved`. Neither permits member playback.

**Safe files and private documents.** Require a clean malware result, complete digest check and sanitized copy before preview. Identity evidence skips public content rules. Only the verifier assigned by a supervisor can open the private copy through its active request. Grant ordinary moderation separately. A supervisor may assign cases without seeing evidence. File clearance never verifies identity. A reviewer must check visible content, reject private identifiers, select an allowed reason and confirm the checksum of the copy reviewed. Missing evidence blocks publication. See [scanner operation](SEARCH_MODERATION.md#queue-operations-and-access).

**Video review.** Require decoded playback to advance and the reviewer to confirm the clip. Bind the decision to the screened copy and, for a verification case, each reviewed video digest and current assignment. These checks record a reviewer’s statement. They cannot prove a person watched every frame. Failed playback, expiry or a changed file requires another preview. A terminal technical rejection never requires opening an unsafe file.

**Concurrent decisions.** Check the file and preview before opening the decision transaction. Recheck the reviewer’s current role, duty and any required assignment under lock before committing. If access has changed, close the preview and sign in again. Only the winning decision sends an owner notice. If a reply is lost, reload the item and verify the recorded reviewer and outcome before deciding whether anything remains to do.

## Download Policy

- Issue member playback links only for approved media within the current viewer’s audience. Sign the reviewed storage version after checking the approval proof. Never sign the quarantine source.
- For approved profile media, check ownership, accepted connection or authorized staff access. Contact-field grants are independent.
- For approved job media, check the poster, assigned worker, authorized staff or current posted-job audience. After blocking or loss of media access, deny fresh links. **Open decision** under MED-012 and DEC-004 concerns the assigned worker, who can still qualify after a block. Preserve access to the assignment record while resolving file access.
- Previously issued URLs permit new direct reads for up to 60 seconds. Expiry cannot recall downloaded bytes.
- Staff preview issuance is separately authorized and audited. A direct byte-range read goes to storage. Keep raw media, extracted contact values and signed URLs out of application logs.

## Operating targets

Measure the 95th percentile from upload confirmation to decision against a target below 30 minutes. Track overdue work and missing scans. Assign high-risk escalations, sample random decisions daily and review detector performance with moderators weekly. Requalify threshold changes before granting automatic authority.

## Audit and Compliance

- Store immutable logs for:
  - AI model version and scores
  - Human reviewer decision
  - Rejection reason codes
  - Appeal outcomes
- Retain moderation evidence according to data-retention policy.

## Appeals

- Owners can request review of an eligible automated photo-format rejection. Repeated requests for the same decision create a single review item. Malware rejections and private verification documents use separate handling.
- Any expanded appeal process requires an independent moderator, an auditable outcome and a defined escalation policy. See [MOD-012 and MOD-013](brd/trust-operations.md#screening-review-and-appeals).
