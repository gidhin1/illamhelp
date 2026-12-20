# Recovering an action when the reply is lost

[REL-004](../brd/service-quality.md) · [Interface register](../brd/contracts.md) · [TC-REL-004-A](cases/service-quality.md) · [Execution and evidence](execution.md)

A timeout leaves the outcome unknown. Stop repeat taps, keep the initiating account and intended target separate from other sessions, and resolve the outcome with current credentials. After sign-out, a block or loss of staff access, clear private state and deny any stale reply. A missing or forbidden record alone cannot prove that a write failed. Never turn an uncertain write into an automatic new command.

This inventory covers 38 active HTTP operations, including a permission check, and five mutating media RPCs. The middle column describes implemented server controls. The last column gives the recovery procedure and remaining limits. Release qualification requires the separate evidence listed below.

## Receipt rules and browser sessions

- **Keyed** means the [command receipt service](../../api-java/src/main/java/com/illamhelp/api/common/CommandReceipts.java) scopes the Idempotency-Key to actor and operation. Use a ten-digit Unix timestamp in seconds, a dot and a lowercase hyphenated UUID. Validity ends 24 hours after issue. A timestamp more than five minutes ahead is invalid. Cleanup has a separate five-minute grace period that does not extend validity.
- The server claims the key, checks a digest of target and operation input, and records the resource ID in the write transaction. A matching replay reads current authorised state. A changed payload conflicts. An expired or superseded command requires a fresh read. Successful replay may show a later state. A rolled-back attempt can still execute on same-key retry, so confirm that intent and access remain current.
- [Member clients](../../packages/shared-types/src/member-commands.ts) retain a key against an actor, path and body fingerprint for keyed writes. Reuse the original request unchanged. The web journal uses session storage and mobile binds storage to the signed-in account. A login change during journal lookup or persistence stops dispatch. A change while awaiting the server invalidates the result for the new login, even if the same member signs back in. A dispatched write may still commit. Loss of the journal, a new tab or a different device may mean a different key. Read first. Require a fresh explicit decision for any new action.
- The [hosted identity route](../../web/src/app/auth/oidc/%5Baction%5D/route.ts) checks the login transaction. If callback completion is uncertain, test the existing session and start a fresh login if needed. Do not replay an authorisation code. The [member proxy](../../web/src/app/api/member/%5B...path%5D/route.ts) checks the origin for writes, matches the initiating login marker against the hosted session and forwards allowed operations and command keys. A proxy outage can occur after upstream commit. Hosted logout consumes only a matching session in Redis and attempts to revoke its latest refresh credential. A delayed response must leave a replacement login intact. App link association and Android callback pages do not establish mutation success.

## Account and credentials

| Operation | Server control | Recovery and remaining risk |
|---|---|---|
| `POST /api/auth/register` | Policy validation followed by identity, profile and acceptance writes. No receipt spans the identity provider and database. | Try sign-in and inspect setup and profile. Escalate partial creation for identity reconciliation. Repeated registration risks a duplicate identity attempt or a misleading username conflict. |
| `POST /api/auth/login` | Credentials and client role checks, with staff OTP. Each success can issue a session. | Check the current session and subject. If unresolved, ask for fresh authentication. Do not store passwords for replay. An orphan session may need revocation. |
| `POST /api/auth/refresh` | Provider validates the refresh credential and client context. Rotation can invalidate the old credential. | Accept only a result for the still-current session. Check for a completed renewal or sign in again. Reusing stale credentials can fail and a delayed response must never undo logout. |
| `POST /api/auth/logout` | Provider logout uses the refresh credential. No durable application receipt. | Clear local access and prevent renewal immediately. Verify remote revocation separately. A network failure can leave a remote session active. |
| `POST /api/auth/member-onboarding` | Subject lock, current terms and privacy acceptance, one profile and missing document receipts only. | Read onboarding status for the same subject. If still incomplete, review current policies before confirming again. Repetition after completion must preserve the profile and acceptance history. |
| `POST /api/auth/account-deletion` | Exact DELETE confirmation, member-only access, sign-in within 15 minutes for a new request, active-booking check, subject lock and deletion marker. Cleanup is queued with relational removal. | Stop local access. A marked subject can receive acceptance again while still authenticated. A 202 acknowledges the request only. If access has ended, use restricted cleanup evidence through authorised support. Never recreate the account to check deletion. |

## Jobs and applications

| Operation | Server control | Recovery and remaining risk |
|---|---|---|
| `POST /api/jobs` | Keyed creation. One receipt binds the submitted job to the poster. | Replay with the same key or check Posted and open the exact job. A new key can create another post. Matching titles alone are ambiguous. |
| `POST /api/jobs/{id}/apply` | Keyed by worker, job and message. One application per worker and job. | Check My applications. A cancelled, rejected or withdrawn result is final. A superseded replay must never reopen an application. |
| `POST /api/jobs/applications/{applicationId}/shortlist` | Keyed owner change on an eligible application to an open job. Private mark only. | Reload the owner's applicant list and restart filtered paging. A later removal or disposition supersedes the mark. Do not notify the worker. |
| `POST /api/jobs/applications/{applicationId}/unshortlist` | Keyed removal of a current private mark, including after audience loss. | Read current owner state. Do not replay removal against a new decision or disclose a hidden applicant to another viewer. |
| `POST /api/jobs/applications/{applicationId}/accept` | Keyed owner selection. The posted job and active applicant must still be eligible. A single winner changes the roster. | Read assignment and application status together. If another selection won, stop. Do not repeat loser notifications or replace the winner. |
| `POST /api/jobs/applications/{applicationId}/reject` | Keyed owner decision on an open application with the submitted reason. | Check the roster. Withdrawal, assignment or cancellation may have won. Do not issue a new rejection or notice. |
| `POST /api/jobs/applications/{applicationId}/withdraw` | Keyed applicant decision subject to the current application and job state. | Check My applications. Keep the final outcome and do not convert an uncertain withdrawal into reapplication. |

## Booking transitions

| Operation | Server control | Recovery and remaining risk |
|---|---|---|
| `POST /api/jobs/{id}/booking/start` | Keyed assigned-worker transition from accepted to in progress. | Check assignment and job state. A replacement, revocation or cancellation invalidates the earlier selection. |
| `POST /api/jobs/{id}/booking/complete` | Keyed poster transition from in progress to completed. | Inspect the job for completion or a later state. Do not duplicate completion notices or infer payment. |
| `POST /api/jobs/{id}/booking/payment-done` | Keyed poster acknowledgement after completion. No amounts or other parameters. | Read payment status. Never initiate a transfer or ask for another payment because the acknowledgement timed out. |
| `POST /api/jobs/{id}/booking/payment-received` | Keyed assigned-worker acknowledgement after payment sent. Empty payload or empty object only. | Check the current job. Receipt or closure may already be recorded. External settlement remains outside the application. |
| `POST /api/jobs/{id}/booking/close` | Keyed poster transition after receipt. | Reload the job and verify closed status. Stop on a changed state. Never replay earlier payment steps. |
| `POST /api/jobs/{id}/booking/revoke-assignment` | Keyed poster request bound to the accepted application and permitted time window. | Reload assignment and roster. A reopened job may already have another worker. Start, replacement or expiry blocks the old intent. |
| `POST /api/jobs/{id}/booking/cancel` | Keyed participant action. Posted work has no accepted application. Assigned or started work requires the reviewed assignment. | Inspect job and affected applications. Do not cancel a replacement assignment. Confirm one private outcome per affected worker and no repeat notices. |

## Relationships and contact permissions

| Operation | Server control | Recovery and remaining risk |
|---|---|---|
| `POST /api/connections/request` | Keyed sender request, unique member pair and invitation identity. Only a changed invitation sends a notice. | Check sent, incoming and accepted lists. A renewed invitation has a different ID. Do not send another invitation to resolve uncertainty. |
| `POST /api/connections/{id}/accept` | Keyed pending invitation, recipient only. | Check accepted contacts and incoming invitations. A replaced or blocked invitation may be unavailable. Never accept a replacement implicitly. |
| `POST /api/connections/{id}/decline` | Keyed invitation. Recipient decline and sender withdrawal have different effects. | Check the appropriate invitation history. Do not apply the earlier decision to a renewed invitation or repeat a notice. |
| `POST /api/connections/{id}/block` | Keyed participant action on the relationship ID. Blocking also withdraws sharing. | Hide private details immediately. Recheck relationship, grants and job access. Assigned work can remain accessible and previously issued media links can outlive the block until expiry. |
| `POST /api/people/block` | Keyed by actor and public handle. Block the pair even without an invitation. | Repeat with the same key and handle. Recheck public discovery and contact access. Never send an invitation to recover a block. |
| `POST /api/safety/reports` | Keyed confidential filing. Independent report, block and receipt limits. | Retry the identical request under the original account. Find the receipt under Help → My reports before starting another filing. History alone cannot prove which payload was submitted. Only the reporter can read its receipt. A new key creates a separate filing. A receipt confirms intake only. |
| `POST /api/consent/request-access` | Keyed accepted pair, requested fields and purpose. Connection change can prevent the write. | Read sent requests or replay unchanged with the same key. A different key can produce a second request and notice. |
| `POST /api/consent/{requestId}/decline` | Keyed owner decision on a pending request. | Read incoming history for the actual outcome. Approval or withdrawal may have won. Suppress duplicate notices. |
| `POST /api/consent/{requestId}/withdraw` | Keyed requester decision on a pending request. | Read sent history. An already granted permission requires its own disposition. Withdrawal cannot be treated as revocation. |
| `POST /api/consent/{requestId}/grant` | Keyed owner choice of requested fields with purpose, valid expiry and current relationship. | Refresh requests and grants, including effective expiry. Never assume a successful historical receipt permits access now. |
| `POST /api/consent/{grantId}/revoke` | Keyed owner action on one grant. The first stop reason and time must survive. | Refresh the grant and recheck field access. A later grant is a separate choice. Do not expose the private reason to the recipient. |
| `POST /api/consent/can-view` | Read-like policy evaluation without a command key. It returns a decision and can create an audit entry. | Re-evaluate on a fresh read. Additional checks can add audit records. Deny disclosure on uncertainty and never reuse a stale positive result. |

## Profiles, alerts and staff

| Operation | Server control | Recovery and remaining risk |
|---|---|---|
| `PATCH /api/profiles/me` | Owner edit token and atomic comparison. Changed shared contacts require a current recipient review. | Reload the owner profile before editing again. Compare saved fields, masks and sharing permissions. Never silently reapply the draft to a newer token. |
| `POST /api/profiles/me/verification` | The owner supplies distinct eligible documents. One active request per member. A competing submission returns VERIFICATION_PENDING. | Read the latest request and compare IDs, time and status. Do not create another request on timeout. A completed review can supersede the active state. Keep documents private. |
| `PATCH /api/notifications/{id}/read` | Recipient and retention checks. The first read timestamp is preserved. | Refresh the alert and unread count. A repeat for the same live alert preserves read time. A missing alert may have expired. |
| `PATCH /api/notifications/read-all` | Recipient-scoped update of current unread alerts. No snapshot or action key. | Refresh unread count and list. Another call could mark later arrivals. Require a new user decision for those alerts. |
| `PATCH /api/admin/oversight/members/{userId}/verify` | Keyed staff action on a public username. Recheck the staff role and lock the eligible account. Bind the key to that account and the requested badge. Change and audit only when the value differs. | Read the member and timeline. A matching repeat preserves the timestamp and history. A changed input or reassigned target conflicts. An accepted key whose setting was reversed returns COMMAND_SUPERSEDED. Never generate a new key to resolve an uncertain result. A distinct new command has no prior-state precondition. |
| `POST /api/admin/oversight/verifications/{id}/review` | Staff review of an active request. Rejection requires trimmed applicant feedback. Approval rechecks the evidence. Recheck the staff role under lock after storage. Only the winning state change records the decision and sends a notice. | Reopen that request across queue states. Check reviewer, decision and audit history. A conflict requires a fresh read. Do not decide again from cached evidence. |

## Media RPCs

| Operation | Server control | Recovery and remaining risk |
|---|---|---|
| `MediaService.CreateUploadTicket` | New media ID per reservation. Owner limits and backlog checks bound pending work. No intent receipt. | Inspect the correct owner list by purpose. A lost ticket may leave an abandoned reservation. Never infer object identity from a filename or request another ticket automatically. |
| `MediaService.CompleteUpload` | Owner and media ID, stored object checks and completion ETag. One state change queues the technical check. | Read owner media status. If completion remains necessary use the original ID and matching ETag. An already completed matching object returns current state. Changed or expired uploads need a new explicit choice. |
| `MediaService.RequestMediaReview` | The owner can appeal an eligible decision. A pending appeal can be returned without queuing another review. | Check the owner record. A later decision can end eligibility. Do not create another appeal after a conflict. |
| `AdminMediaService.ProcessModerationJobs` | Authorised scanner operation. Each job is separately claimed with a lease. The batch has no replay receipt. | Compare queue state and batch audit counts. A repeat may select different work. Recover expired leases individually and avoid automatically repeating the batch. |
| `AdminMediaService.ReviewMedia` | Staff decision against the specific reviewed copy. Recheck the reviewer’s role in the write transaction after storage. A matching completed decision checks reviewer, notes, reason and proof. A different or stale decision conflicts. | Refresh moderation details and audit history. Verify the exact copy before acting. Replaying a matching decision must not duplicate the owner notice. Verification documents follow their own review workflow. |

## Local evidence by operation

The [HTTP relay](../../api-java/src/test/java/com/illamhelp/api/ReplyLoss.java) forwards the write once on loopback. It consumes the complete upstream response and closes the client connection before sending headers. The test requires the expected upstream status and an I/O failure other than timeout. The gRPC fixture suppresses one successful unary message and returns UNAVAILABLE. It disables transport retries and checks the injected failure description. A server error cannot count as a lost success. The [local results](local-results.md) distinguish these checks from pre-send browser disconnections.

| Scope | Lost replies exercised | Reconciliation evidence |
|---|---|---|
| [Account](../../api-java/src/test/java/com/illamhelp/api/AuthRecoveryHttpTest.java) | Registration, login, refresh, logout and deletion | Fresh sign-in recovers the same subject and two receipts. Logout invalidates that session's refresh token. A separate deletion fixture checks one marker, a repeat acknowledgement and loss of member access. It stops before erasure by the cleanup worker. |
| [Member actions](../../api-java/src/test/java/com/illamhelp/api/MemberMutationContractHttpTest.java) | Onboarding, verification submission, mark one read and mark all read | Reload setup and the private request. Check one submission, the original read timestamp, the other account and unread arrivals after the first action. |
| [Profile](../../api-java/src/test/java/com/illamhelp/api/ProfileSharingHttpTest.java) | Owner profile edit | Read the saved edit across sessions. A stale submission cannot overwrite a subsequent change. |
| [Marketplace](../../api-java/src/test/java/com/illamhelp/api/jobs/JobRecoveryHttpTest.java) | All seven job and application writes and seven booking transitions | Two same-key submissions lose their replies. Deny replay without current terms, restore access and reconcile the original key. Compare job state, private shortlist, audit history and recipient alerts. Payment actions here record member statements only. |
| [Connections](../../api-java/src/test/java/com/illamhelp/api/ConnectionRecoveryHttpTest.java) and [sharing](../../api-java/src/test/java/com/illamhelp/api/ConsentCommandHttpTest.java) | Four connection and six consent operations, including the permission check | Reconcile the original invitation and consent IDs. Verify current permission after a block, stale decisions after a renewed invitation, private reasons and notice counts. |
| [Direct block](../../api-java/src/test/java/com/illamhelp/api/ConnectionRecoveryHttpTest.java) and [safety](../../api-java/src/test/java/com/illamhelp/api/profiles/SafetyReportHttpTest.java) | Drop successful replies for both new commands, replay across clients and race delivery | One relationship and one receipt per filing. No target notification, shared notes or evidence disclosure. |
| [Staff](../../api-java/src/test/java/com/illamhelp/api/StaffAuditHttpTest.java) | Direct badge change and verification decision | Concurrent matching badge updates produce one change. Replay after reversal or handle reassignment conflicts. A new role during evidence reads prevents approval. Confirm the decision from a fresh queue read, reject conflicting decisions and deny recovery after role removal. |
| [Media](../../api-java/src/test/java/com/illamhelp/api/media/MediaRecoveryGrpcTest.java) | All five write RPCs and the separate object PUT | Inspect the original reservation. A second conditional PUT is refused. Confirm the same upload without a returned ETag and check one queued job. Reconcile the batch from evidence and retry the appeal and decision against the original asset. Check notices, conflicts and loss of access. Hold the write target until both completions, appeals or competing reviewers reach PostgreSQL. Count one review decision and one notice per outcome. The decision path uses a synthetic scanner verdict. |

## Evidence still required

Complete the per-operation concurrency and access-change matrix. Include partial registration across the identity service and PostgreSQL, overlapping renewal and logout, interrupted cleanup, competing ticket reservations near quota and concurrent manual scanner batches. Check role changes through an actual issuer as well as database role changes. Test journal loss and recovery on physical devices and through the deployed proxy. Client labels in the HTTP and RPC fixtures represent token claims. Independent release review and operational load qualification remain open. Store opaque references and counts only.
