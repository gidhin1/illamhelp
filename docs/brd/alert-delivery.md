# In-app alert delivery

[Membership requirements](membership.md) · [Job and contact rules](marketplace.md) · [Acceptance cases](../qa/cases/membership.md) · [Client actions](../../packages/shared-types/src/alerts-ui.ts)

The inbox is private to the signed-in recipient. Each row below describes one committed transition. A role in the recipient column gets one alert. The message column gives its meaning and permitted context. The destination is a fixed client action. “Information” means there is no link. The inbox sends no email, SMS or push message.

## Delivery and expiry

- Use the transition key in the table together with the event type and recipient. The key describes the database change that produces the alert. Command receipts, conditional updates and row locks prevent repeats. There is no separate client deduplication key. The alert and business change commit or roll back together. A later invitation or fresh assignment on the same job is a separate event.
- **All rows expire from the inbox 90 days after creation.** The default is 2,160 hours using the database clock. Exclude alerts at or beyond the boundary from lists, counts and read operations. Return the same 404 for an expired, missing or foreign single alert. This proposed visibility window needs product approval before launch. Data deletion, legal holds and audit retention remain separate decisions under [governance](governance.md).
- A count and its page share a database snapshot. Preserve the first read time. Mark all covers the recipient’s entire unexpired inbox, including unloaded pages. Opening a destination does not mark an alert read.
- Refresh on return and every minute while active. On a failed request show an unavailable state with a way to retry. Reconcile the page and count after a read or retry. Check the first page even if the total stays the same. If older pages are open, preserve the reading position and offer a refresh when the first page changes. Ignore late responses from an earlier account. A count of zero requires a successful response.
- Recheck authorization when opening a destination. Lost access, a block or a removed target cannot be bypassed by an old notice. Handle unavailable details without disclosing membership, contact fields or the reason for a block. Never use a URL from the alert body.

## Applications and bookings

Application events carry the job and the recipient’s relevant application ID. Booking events carry the job ID. Do not include applicant names, private marks, addresses, decision notes, payment details or a competing application ID. An owner action for a job without a usable ID opens Posted jobs.

| Event | Committed trigger | Recipient | Safe message | Destination | Transition key |
|---|---|---|---|---|---|
| `job_application_received` | Application submitted | Owner | New application | Applicants | Application |
| `job_application_accepted` | Assignment succeeds | Selected worker and owner | Accepted for the worker, assigned for the owner | Information | Accepted application |
| `job_application_rejected` | Explicit rejection or another application selected | Each newly rejected applicant | Application was not selected | My applications | Rejected application |
| `job_application_cancelled` | Open job cancelled | Each still active applicant | Job cancelled | My applications | Cancelled application |
| `job_assignment_revoked` | Assignment revoked before start | Former assignee and owner | Assignment ended for the worker, wait for new applications for the owner | Information | Former accepted application |
| `job_booking_cancelled` | Assigned booking cancelled | Other participant | Booking cancelled | Information | Job |
| `job_booking_paused` | Staff withdraw the approval during an assignment | Job owner | Wait for staff review | Job | Job and withdrawal |
| `job_booking_resumed` | Fresh approved Government ID releases the hold | Job owner | Check the next available action | Job | Job and new approval |
| `job_booking_started` | Worker starts | Owner | Work started | Job | Job |
| `job_booking_completed` | Owner marks work complete | Worker | Work complete, payment is separate | Assigned to me | Job |
| `job_payment_done` | Owner reports sending payment | Worker | Check receipt before confirming | Assigned to me | Job |
| `job_payment_received` | Worker confirms receipt | Owner | Receipt confirmed, job can close | Job | Job |
| `job_booking_closed` | Owner closes | Worker | Job closed | Assigned to me | Job |

Only the active applications changed by assignment or cancellation produce notices. An earlier withdrawal or rejection is final. A private shortlist change, a withdrawal and a failed or stale command produce no job alert. Payment alerts reflect participant statements and do not establish a transfer of funds.

## People, contacts, verification and media

Use only the relevant connection, request, grant, verification or media ID. Verification can include the decision and media can include a safe reason code. Exclude contact values, purposes, reasons typed by members, document details, reviewer notes, scanner output and storage links.

| Event | Committed trigger | Recipient | Safe message | Destination | Transition key |
|---|---|---|---|---|---|
| `connection_request_received` | Invitation created | Invitee | New connection request | People | Invitation |
| `connection_request_accepted` | Invitation accepted | Inviter | Request accepted | People | Invitation |
| `connection_request_declined` | Invitee declines | Inviter | Request declined | People | Invitation |
| `consent_request_received` | Contact request created | Contact owner | Review sharing request | Privacy | Request |
| `consent_request_declined` | Owner declines | Requester | Request declined | Privacy | Request |
| `consent_request_withdrawn` | Requester withdraws | Contact owner | Request withdrawn | Privacy | Request |
| `consent_grant_received` | Owner grants access | Requester | Review shared fields | Privacy | Grant |
| `consent_grant_revoked` | Owner explicitly revokes | Grantee | Sharing stopped | Privacy | Grant |
| `verification_approved` | Staff approve | Verified member | Verified badge available | Verify | Verification request |
| `verification_withdrawn` | Staff invalidate booking approval | Worker | Submit Government ID for review | Verify | Withdrawal |
| `verification_rejected` | Staff reject | Request owner | Check feedback and resubmit | Verify | Verification request |
| `media_approved` | Review approves | Uploader | Available to authorized viewers | Information | Moderation job |
| `media_rejected` | Final review or technical rejection | Uploader | Safe reason and next step | Information | Moderation job |

An invitation withdrawal, block or grant expiry is silent. Verification uses its own private workflow. Confirmed technical rejections include invalid size, unsupported format, confirmed malware and a photo format mismatch. A failed upload validation before review, scanner timeout, retry, superseded scan or pending human review cannot produce a final rejection notice. An appeal may result in a new decision. The reserved `system_announcement` type has no publisher or action.

## Evidence for review

Compare the [job transitions](../../api-java/src/main/java/com/illamhelp/api/jobs/JobsService.java), [batch decisions](../../api-java/src/main/java/com/illamhelp/api/jobs/JobRepository.java), [inbox queries](../../api-java/src/main/java/com/illamhelp/api/notifications/NotificationRepository.java) and [remaining producers](membership.md) against the cases for ALT-002 through ALT-006. Check the same inbox from independent sessions, interrupt a refresh, change accounts and repeat on signed builds before release.
