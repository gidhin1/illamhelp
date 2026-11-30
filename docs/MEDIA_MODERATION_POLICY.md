# Media Moderation Policy

## Purpose

Define strict controls for image/video uploads so IllamHelp shows only professional, service-related media to the public.

## Scope

Applies to:

- Provider portfolio media
- Job-related proof media
- Service completion evidence
- Any user-generated image/video displayed in public or shared views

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
2. The scanner claims a PostgreSQL job with a lease and reads the quarantined bytes outside the transaction. It checks the lease and object identity again before committing. A confirmed malware signature, disallowed type or size, or a confirmed photo-format mismatch can cause a technical rejection.
3. Configured tools can inspect photo dimensions, read text with English and Malayalam OCR, sample video frames, transcribe audio locally and return explicit-imagery evidence. Incomplete or ambiguous coverage goes to staff. Transient scan failures are retried after 1, 5 and 30 minutes. Exhausted retries go to review with the file still private.
4. A reviewer checks the evidence and the applicable service-content rules. Member playback requires both approval and permission to see the job or profile. A detector pilot using synthetic media has begun. Held-out qualification is still required before expanding automatic decisions. [Qualification plan](../BACKEND_SEARCH_MODERATION_PLAN.md#visual-detector-qualification-protocol)

## Media States

- `uploaded`
- `scanning`
- `ai_reviewed`
- `human_review_pending`
- `approved`
- `rejected`
- `appeal_pending`
- `appeal_resolved`

## Download Policy

- Issue member playback links only for approved media within the current viewer’s audience.
- Previously issued URLs allow direct object reads for up to 60 seconds. Blocking or revoking access prevents issuance of a new URL.
- Staff preview issuance is separately authorized and audited. A direct byte-range read goes to storage. Keep raw media, extracted contact values and signed URLs out of application logs.

## SLA and Operations

- Standard moderation SLA target: `< 30 minutes` P95
- Escalation queue for high-risk media
- Daily moderation quality audit with random sampling
- Weekly AI threshold tuning with moderator feedback

## Audit and Compliance

- Store immutable logs for:
  - AI model version and scores
  - Human reviewer decision
  - Rejection reason codes
  - Appeal outcomes
- Retain moderation evidence according to data-retention policy.

## Appeals

- Owners can request review of an eligible automated photo-format rejection. Repeated requests for the same decision create a single review item. Malware rejections and private verification documents use separate handling.
- Appeal must be reviewed by a different moderator.
- Appeal decision is final and auditable.
