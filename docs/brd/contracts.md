# Interfaces and data dictionary

[Business requirements](../../BUSINESS_REQUIREMENTS.md) · [Screen actions](screens.md) · [Data policy](governance.md) · [Service quality](service-quality.md)

This is the interface baseline at the reviewed commit. The tables describe service entry points even when a client hides a control. A route's existence proves neither that every UI exposes it nor that the service is ready for release. The business annexes give actors, exceptions and acceptance outcomes. The typed records and schema below give the format.

## Access and exchange rules

| ID | State | Contract and acceptance evidence |
|---|---|---|
| INT-001 | Built | JSON controllers under `/api` use the configured Spring prefix. The four public authentication exchanges, health probes, documentation routes and the disabled public media GET route permit anonymous requests. Member onboarding and account deletion require authentication and apply their own service checks outside the general active-account rule. Use the correct audience/client, current role, valid session and authorized object. Test missing, mismatched and deleted identities. [Access rules](../../api-java/src/main/java/com/illamhelp/api/config/SecurityConfig.java) · [Prefix and CORS](../../api-java/src/main/java/com/illamhelp/api/config/WebConfig.java) |
| INT-002 | Built | All jobs and connections POST requests, direct blocks, safety reports, the five contact writes and the staff badge PATCH require `Idempotency-Key` containing Unix seconds, a dot and a lowercase UUID. Preserve the key, target, actor and content through retry and credential renewal. Revalidate the result and reject conflicting, expired or superseded intent. Verify two concurrent deliveries, then a retry after losing access. An access denial after a lost response must leave the original key available to the same member. [Receipts](../../api-java/src/main/java/com/illamhelp/api/common/CommandReceipts.java) · [Client](../../packages/shared-types/src/member-commands.ts) |
| INT-003 | Partial | Page tokens are opaque to clients. Jobs, People and confidential report receipts use scoped mechanisms. Several other lists use a cursor encoding order values. Reapply authority and filters on every read. Never grant access from cursor content. Exercise invalid, cross-account, stale and changed-filter tokens, then a fresh start. [Scoped cursor](../../api-java/src/main/java/com/illamhelp/api/common/ScopedListCursor.java) · [Other keyset pages](../../api-java/src/main/java/com/illamhelp/api/common/CursorPages.java) |
| INT-004 | Partial | Supply safe stable codes and recovery steps. The HTTP exception handler carries `statusCode`, `message` (string or list), `error` and optional `code`. The API returns `INVALID_REQUEST` for malformed bodies and bindings, `INVALID_INPUT` for field validation and `SERVICE_BUSY` for temporary database failures. At HTTP admission, return 413 `REQUEST_TOO_LARGE` above 256 KiB of JSON, 429 `RATE_LIMITED` on an exhausted actor budget and 503 `SERVICE_BUSY` on local capacity exhaustion. Send `Cache-Control: no-store` and supply `Retry-After` in seconds for those 429 and 503 responses. An uncertain rotation returns 503 `REFRESH_UNCONFIRMED` and unconfirmed remote logout returns 503 `LOGOUT_UNCONFIRMED`. Never instruct the client to replay a possibly spent credential. Do not echo rejected values. Clients translate recognised codes and use safe defaults for unknown messages. Filters, gateways and security challenges can differ. Test empty bodies, multiple invalid fields, stale selections and a lost network response. Never display internal exception text. [HTTP errors](../../api-java/src/main/java/com/illamhelp/api/common/ApiExceptionHandler.java) · [UI translation](../../packages/shared-types/src/ui-errors.ts) |
| INT-005 | Partial | Enforce server validation even when controls constrain input. Match types, Unicode length, normalization, duplicate identity rules, explicit null, omitted, blank, invalid enum, invalid timestamp, unknown ID and boundary values across clients. Compare the reviewed contract against generated OpenAPI, protobuf and client requests. Fail the affected release on an unhandled breaking difference. The [reviewed HTTP and RPC shapes](../qa/interface-shapes.md) catch structural drift. Keep behavioural checks for validation rules, client mapping and [recovery](../qa/mutation-recovery.md). |
| INT-006 | Required | Classify fields in each audience-specific response, log, export, search document, notification and error. Inspect response bytes with viewer-specific fixtures even when the screen hides a field. Include mixed private/public responses, cache hits, denial, reset and deletion. Never expose secrets, staff evidence or precise location through generic serializers. |

**Failure vocabulary.** 400 requires correction. 401 requires renewal or sign-in. 403 withholds an action or requires authorized setup. A neutral 404 covers unavailable objects. On 409 reload authority before repeating intent. 413 requires a smaller request. On 429 or temporary 503 honor available retry instructions and back off. Do not turn timeouts into empty search results. gRPC maps these classes to invalid argument, unauthenticated, permission denied, not found, already exists, resource exhausted or unavailable as applicable. Surfaces must handle an unknown internal error safely. [RPC mapping](../../api-java/src/main/java/com/illamhelp/api/media/GrpcMediaMappers.java) · [Retry semantics](../../api-java/README.md)

## Member and staff HTTP contracts

Paths in the following tables include the API prefix. A named record links conceptually to the field register below. GET inputs are query parameters and path placeholders are explicit. JSON bodies apply to mutations where listed. Request metadata, server time and the actor derived from authentication are distinct from member-entered fields.

### Identity, account and health

[Authentication](../../api-java/src/main/java/com/illamhelp/api/auth/AuthController.java) · [Onboarding](../../api-java/src/main/java/com/illamhelp/api/auth/MemberOnboardingController.java) · [Deletion](../../api-java/src/main/java/com/illamhelp/api/auth/AccountDeletionController.java) · [Health](../../api-java/src/main/java/com/illamhelp/api/health/HealthController.java)

| Request | Actor and input | Success or boundary |
|---|---|---|
| `POST /api/auth/register` | Visitor, RegisterRequest plus legal receipts | 202 VerificationNotice without credentials. One pending identity and private profile. A delivery outage returns 503. Reconcile before retry. |
| `POST /api/auth/login` | Username or email and password, OTP for staff | 201 AuthSession only for a verified email. A correct password with an unverified member email requests another link and returns 403 without a session on successful delivery. No privilege from a caller-supplied role. Staff sign-in returns 403 with `STAFF_ACCESS_UNAVAILABLE` and no credentials if email proof fails, the issuer omits the staff role, the roles disagree or a conflicting handle prevents provisioning. Leave the account and independent sessions unchanged. |
| `POST /api/auth/refresh` | RefreshRequest, correct client context | 201 renewed session. Recheck signed email proof on the replacement for members and staff. Reject an invalid credential and prevent a stale refresh overwriting logout. If either staff role has been withdrawn, return 403 with `STAFF_ACCESS_UNAVAILABLE` and no credentials. Attempt to retire the rejected replacement. |
| `POST /api/auth/logout` | RefreshRequest | 201 LogoutResponse. Clear local state and stop future renewal. |
| `GET /api/auth/me` | Active principal | AuthenticatedUser with identifiers, roles and type. |
| `POST /api/auth/member-email-verification` | Unverified hosted member bearer. No supplied address or subject. | 202 VerificationNotice. Limit all sends per identity to three per 15 minutes. Return 429 on excess and 503 for provider failure. |
| `GET /api/auth/member-onboarding` | Verified member-client bearer | Completion and current document identifiers. |
| `POST /api/auth/member-onboarding` | Same client, MemberOnboarding.Request | Validate identity and current policy acceptance. Return status on repeat. |
| `POST /api/auth/account-deletion` | Recently signed-in member, exact confirmation text `DELETE` | 202 receipt. Active bookings return 409 `DELETION_ACTIVE_BOOKING` before deletion. Recheck the account after an uncertain reply. Distinguish acceptance from completion of external cleanup. |
| `GET /api/health/startup` | Probe | 200 when started, otherwise 503. |
| `GET /api/health/live` | Probe | Process liveness, 200 or 503. |
| `GET /api/health` | Probe | Readiness and recent successful database check, 200 or 503. |

### Jobs and applications

[Lists](../../api-java/src/main/java/com/illamhelp/api/jobs/JobListsController.java) · [Actions](../../api-java/src/main/java/com/illamhelp/api/jobs/JobsController.java) · [Marketplace decisions](marketplace.md)

| Request | Principal, input and action | Result |
|---|---|---|
| `GET /api/jobs/discover` | Eligible member, Discover filters and order | DiscoverPage with cards, partial signal, availability of ranking, next cursor and time. |
| `GET /api/jobs/mine/posted` | Poster, Paging | Own posted inventory and applicant counts. Unknown counts remain unknown. |
| `GET /api/jobs/mine/assigned` | Worker, Paging | Assigned cards. |
| `GET /api/jobs/mine/applications` | Applicant, Paging | Own applications with a nullable job summary. A lost audience leaves the application ID, state and submission time visible to the applicant. |
| `GET /api/jobs/search` | Member, SearchJobsRequest | List of authorized job records. Both search paths use the same inclusive radius check in DSC-003. |
| `GET /api/jobs/{id}` | Authorized viewer, canonical job UUID | JobRecord or neutral unavailability. Only the owner of an accepted job gets UTC `assignmentRevokeUntil` and `serverNow` on detail. Both fields are null otherwise. |
| `POST /api/jobs` | Poster, CreateJobRequest | 201 JobRecord. On replay the same ID may now have a later status. Clients check the UUID, status and submitted category, title, description, location text and visibility before confirming the post. The optional public city label is absent from the response. |
| `POST /api/jobs/{id}/apply` | Eligible non-owner, optional ApplyJobRequest | 201 application. One per worker and job. |
| `GET /api/jobs/{id}/applications` | Member, canonical job UUID, optional `limit`, `cursor` and `shortlistedOnly` (default false) | ApplicantRoster.Page with `items`, `total`, `nextCursor` and `limit`. The owner sees all application states. Applicants see only their own record. Other members receive an empty page with total zero, as for an unknown job. |
| `POST /api/jobs/applications/{applicationId}/shortlist` | Job owner, eligible applied worker, posted job, Idempotency-Key | 201 ApplicationRecord with private status `shortlisted`. No assignment, alert or change to public timestamps. |
| `POST /api/jobs/applications/{applicationId}/unshortlist` | Job owner, shortlisted worker, posted job, Idempotency-Key | 201 ApplicationRecord with status `applied`. Removal remains available after loss of audience. |
| `POST /api/jobs/applications/{applicationId}/accept` | Job owner, current active application | 201 winning application, others still active become rejected with one notice each. A stale decision returns 409. |
| `POST /api/jobs/applications/{applicationId}/reject` | Job owner, optional ReasonRequest | 201 final rejection. A stale action after cancellation or withdrawal returns 409 without an alert. |
| `POST /api/jobs/applications/{applicationId}/withdraw` | Applicant | 201 final withdrawal. |
| `POST /api/jobs/{id}/booking/start` | Assigned worker | 201 work in progress. |
| `POST /api/jobs/{id}/booking/complete` | Poster | 201 work completed. |
| `POST /api/jobs/{id}/booking/payment-done` | Poster | 201 member statement of payment sent. Empty body or `{}` only. Query parameters or additional fields return 400 PAYMENT_ACKNOWLEDGEMENT_ONLY. |
| `POST /api/jobs/{id}/booking/payment-received` | Assigned worker | 201 member statement of receipt. Same acknowledgement-only validation as payment sent. |
| `POST /api/jobs/{id}/booking/close` | Poster | 201 closed record. |
| `POST /api/jobs/{id}/booking/revoke-assignment` | Poster, RevokeAssignmentRequest naming the accepted application | 201 reopened job. Return 409 on replacement, Start or expiry. The expiry code is `ASSIGNMENT_REVOKE_EXPIRED`. |
| `POST /api/jobs/{id}/booking/cancel` | Participant, CancelBookingRequest. Supply the reviewed application ID for assigned work. Omit it or use null on an open post. | 201 cancelled. Return 409 for changed assignment or completed work. |

**Application outcomes (APP-007).** Open-post cancellation changes only active applications to `cancelled` and sends each affected worker a private notice. Revoke and Cancel check the reviewed assignment under the job lock. Binding is part of the command receipt. Replaying Revoke after another assignment returns 409. Nonparticipants receive 404 for booking commands regardless of job state. See the [delivery table](alert-delivery.md).

**Private shortlist (APP-006).** Only the poster can filter with `shortlistedOnly=true`. Non-owners receive 403, even for an empty selection. Count and page matching records on the server. A change to the shortlist invalidates a filtered cursor, even if the total stays the same. Changing filters starts a new page. For writes, a non-owner receives 403, an unknown application 404 and an ineligible or superseded choice 409. A successful retry returns the current owner decision without repeating the change. Own history, the applicant’s detail view and every Apply response keep `applied` until a participant makes a final decision. No private mark enters the staff timeline.

**Applicant paging (APP-003).** The default page size is 20. Limits outside 1–100 return 400. The first owner read waits for pending submissions on this job, captures the latest intake and releases the job lock before counting. The unfiltered total covers that intake across all statuses. Later submissions appear on refresh. Pages return the newest applications first, ordered by creation time and then application UUID, both descending. Each continuation checks current ownership and reads current statuses. The public provider handle grants no contact access.

Fetch the next page on demand. A null `nextCursor` marks the end. The signed cursor is scoped to the member, job and filter and expires ten minutes after the first page. On HTTP 400 with `PAGE_RESTART_REQUIRED`, clear the roster and restart without a cursor. This includes an invalid or expired cursor, a changed owner or a page that cannot reconcile with the initial count. [PostgreSQL and HTTP checks](../../api-java/src/test/java/com/illamhelp/api/jobs/ApplicantRosterHttpTest.java) cover assigning the oldest of 101 tied applicants, concurrent intake, scope and expiry.

### Relationships and disclosure

[People](../../api-java/src/main/java/com/illamhelp/api/connections/PeopleController.java) · [Connections](../../api-java/src/main/java/com/illamhelp/api/connections/ConnectionsController.java) · [Contact decisions](../../api-java/src/main/java/com/illamhelp/api/consent/ConsentController.java)

| Request | Actor and input | Result |
|---|---|---|
| `GET /api/people/members` | Member, Search | Identifier or name matches from public directory fields. |
| `GET /api/people/workers` | Member, Search | Eligible worker candidates for requested terms and place. |
| `GET /api/people/incoming` | Recipient, People paging | Pending incoming invitations. |
| `GET /api/people/sent` | Sender, People paging | Pending outgoing invitations. |
| `GET /api/people/accepted` | Participant, People paging | Accepted connections only. Contact selection uses this cursor independently from sharing histories. |
| `GET /api/connections` | Participant, limit and cursor | ConnectionListResponse. Preserve the distinction between invitation and relationship IDs. |
| `POST /api/connections/request` | Sender, ConnectionRequest | 201 current invitation or relationship outcome. |
| `POST /api/connections/{id}/accept` | Recipient, invitation ID | 201 accepted relationship. |
| `POST /api/connections/{id}/decline` | Recipient declines or sender withdraws, invitation ID | 201 declined record. |
| `POST /api/connections/{id}/block` | Participant, relationship ID | 201 blocked relationship. Recheck sharing, jobs and media. |
| `POST /api/people/block` | Active member, MemberBlockRequest, command key | 200 MemberBlockResponse with blocked status only. Upsert a pair and revoke sharing without sending an invitation or alert. Keep assigned work accessible. |
| `POST /api/safety/reports` | Active member, SafetyReport, command key | 201 SafetyReceipt. Capture a public handle for a member or a UUID for a job, media item, connection or application. Never resolve the target or signal its existence. An unverified reference can outlive its subject. |
| `GET /api/safety/reports` | Active reporter. Optional `X-Report-Cursor` request header. | 200 SafetyReceiptPage. Newest first by creation time then ID, five per page. Private, no-store. An invalid, expired or foreign cursor returns 400. Restart from the latest page. The ten-minute window does not extend with each page. No report target, reason, evidence or staff data. |
| `GET /api/safety/reports/{id}` | Original reporter only, case UUID | 200 SafetyReceipt. Identical 404 for unknown, malformed and other members’ references. No narrative, reporter, target, staff decision or evidence in the response. |
| `GET /api/consent/requests` | Participant, limit and cursor | Access request history. `resolvedAt` is null while pending and records the decision time for either participant. A block closes pending requests as `closed` without exposing the reason or triggering an alert. |
| `GET /api/consent/grants` | Participant, limit and cursor | Grant history reports active, revoked or expired. Expiry at or before the read time takes precedence unless the grant was revoked earlier. Only active and unexpired grants on accepted connections can authorize a field. Only the grant owner sees the note they entered on revocation. Automated revocations expose no reason in member history or replays. |
| `POST /api/consent/request-access` | Requester in an accepted connection, RequestAccessRequest, command key | 201 pending request. Requests and grants accept one to four distinct contact fields. Trim the purpose as in JavaScript, then require 3–200 UTF-16 code units with no NUL or unpaired surrogate. Notify the contact owner once. A stale or mismatched connection returns 409. Refresh the recipient list and history. |
| `POST /api/consent/{requestId}/decline` | Contact owner, command key, no body | 200 AccessRequestRecord with `rejected` and a decision time. Notify the requester once. Malformed ID returns 400, an absent or unrelated request returns 404, the wrong participant returns 403 and a stale decision returns 409. |
| `POST /api/consent/{requestId}/withdraw` | Requester, command key, no body | 200 AccessRequestRecord with `cancelled` and a decision time. Notify the owner once. Malformed ID returns 400, an absent or unrelated request returns 404, the wrong participant returns 403 and a stale decision returns 409. |
| `POST /api/consent/{requestId}/grant` | Contact owner, GrantAccessRequest, command key | 201 permission for a nonempty requested subset. Notify the recipient once. A malformed or past expiry returns 400. A non-owner receives 403. A prior block, resolved request, conflicting active grant or expiry while waiting for the connection returns 409. |
| `POST /api/consent/{grantId}/revoke` | Contact owner, RevokeAccessRequest, command key | 201 stopped access. Preserve the first reason and time. Notify the recipient once. A non-owner receives 404. A fresh command for an already revoked grant returns 409. |
| `POST /api/consent/can-view` | Viewer, CanViewRequest, no command key required | 201 Boolean decision for a public username and field. A UUID-shaped name is a username. Returns no contact value. |

The five contact writes use the `Idempotency-Key` header described in INT-002. A duplicate delivery returns the current authorized request or grant. Replaying an approval after revocation must return the revoked state. A changed target or payload under the same actor, operation and key returns 409. Keep contact values, purposes and revocation reasons out of notifications.

### Profiles, alerts and staff oversight

[Profiles](../../api-java/src/main/java/com/illamhelp/api/profiles/ProfilesController.java) · [Notifications](../../api-java/src/main/java/com/illamhelp/api/notifications/NotificationController.java) · [Staff controller](../../api-java/src/main/java/com/illamhelp/api/audit/AdminOversightController.java)

| Request | Actor and input | Result |
|---|---|---|
| `GET /api/profiles/me` | Self | ProfileRecord with own contact data and an owner-only `editToken`. The owner dashboard and successful saves also supply this token. |
| `GET /api/profiles/me/sharing-impact` | Self, comma-separated distinct `fields` from email, phone, alternatePhone and fullAddress. Optional cursor. | SharingPage with at most 50 active recipients and affected fields. No contact values. Only the last page supplies a sharingToken. Pages and confirmation expire ten minutes after the first page and bind the owner, edit token and exact field set. Invalid continuations return 400. |
| `PATCH /api/profiles/me` | Self, UpdateProfileRequest | Supply current editToken. Omitted and null values retain existing data. Use clearFields to remove contacts, lastName, city or area, and an empty list to clear serviceCategories. Active grants persist. Review all affected recipients and send the final sharingToken before changing shared contacts. A stale edit or grant change returns 409 PROFILE_CHANGED. Missing, mismatched or expired confirmation returns 409 SHARING_REVIEW_REQUIRED when review is needed. Refresh and review again. Sign-in details are separate. |
| `GET /api/profiles/me/dashboard` | Self | One snapshot of profile, counts and three latest own posts ordered by creation then ID descending. See PRF-002 for the scope of totalConnections, pendingConnections, consentRequests, activeConsentGrants, totalJobs and totalMedia. |
| `GET /api/profiles/{userId}` | Eligible viewer, public username | Viewer-specific fields. Audit staff access using the resolved account. Unknown or blocked profiles return 404. |
| `GET /api/profiles/me/verification` | Self | Latest verification or null. |
| `POST /api/profiles/me/verification` | Self, SubmitVerificationRequest | 201 verification record. Require distinct, eligible private documents owned by this member. Invalid selections fail with 400. A concurrent active request returns 409 `VERIFICATION_PENDING`. Read the latest status before resubmitting. |
| `GET /api/notifications` | Self, unreadOnly defaults false, limit and cursor | Items, cursor and unread total from one snapshot. Malformed cursor returns 400. |
| `GET /api/notifications/unread-count` | Self | Current unexpired unread number. The [90-day visibility rule](alert-delivery.md) applies to all four inbox methods. |
| `PATCH /api/notifications/{id}/read` | Recipient | First read time preserved. Malformed ID returns 400. Expired, foreign and missing IDs return 404. |
| `PATCH /api/notifications/read-all` | Recipient | Updated count scoped to that account. |
| `GET /api/admin/oversight/timeline` | Staff, TimelineRequest | Look up a public username or exact staff investigation subject ID. A matching username takes precedence. Page requests, grants and activity independently. The [effective grant status](../../infra/db/migrations/V0001__baseline.sql#L892) is shared with member history. Supply both section and cursor to continue one collection. Unknown member returns 404. |
| `PATCH /api/admin/oversight/members/{userId}/verify` | Staff, public username, required verified flag and `Idempotency-Key` | Return only BadgeReceipt. Recheck the current staff role and eligible subject on every request. Reject a reassigned handle, changed input or superseded result on replay with 409. Audit each actual change once. A repeated current value preserves the timestamp and history. Unknown username returns 404. Dedicated privilege and justification remain release requirements. |
| `GET /api/admin/oversight/verifications` | Staff, VerificationListRequest | Search by member or request across all matching rows, filter by status and sort by time and ID before paging. Return the full matching total. |
| `POST /api/admin/oversight/verifications/{id}/review` | Staff, VerificationReviewRequest | 201 decision and reviewer record. Recheck the reviewer’s role after evidence reads inside the decision transaction. A role change returns 403. Notes are capped at 1,000 UTF-16 units before trimming. Rejection requires at least eight after trimming. Invalid request UUIDs, malformed Unicode, NUL and invalid feedback return 400 without a decision or notice. A valid receipt must match the request and decision and include the member, reviewer and decision time. A completed review or changed evidence returns 409. Clear the stale preview and reload the queue. |

**Excluded from active media contracts.** The two [member](../../api-java/src/main/java/com/illamhelp/api/media/MediaController.java) and [staff](../../api-java/src/main/java/com/illamhelp/api/media/AdminMediaController.java) controllers register eight disabled URL patterns. Requests reaching these handlers return 410. No client should depend on them. Remove dead routes, related allowances and obsolete HTTP-only media throttling together when enforcing the single current contract. Generate OpenAPI only in the isolated contract test. The runnable API excludes the generator and Swagger UI. Verify the [route list](../../api-java/src/test/resources/api-documentation-paths.txt) at the externally reachable ingress before launch. Restrict configured actuator information and metrics to approved staff and monitoring paths.

### Browser edge

| Entry | Contract and release test |
|---|---|
| [GET /auth/oidc/[action]](../../web/src/app/auth/oidc/%5Baction%5D/route.ts) | Password, configured Google or Facebook, configured reset, and callback use state, PKCE and nonce checks. Validate the permitted return destination, single-use callback and expired or cancelled login. |
| [Member proxy /api/member/[...path]](../../web/src/app/api/member/%5B...path%5D/route.ts) | Allow only jobs, People, profiles, connections, consent, notifications, confidential reports and selected auth and media operations. Require `X-IllamHelp-Confirmed-Login` to match the cookie’s Redis session for every hosted REST request, gRPC-Web call and logout. For allowed routes, reject foreign origins or absent origin on non-GET requests with 403, including RPC reads. With a valid origin, a missing or mismatched marker returns 401. Forward only the server’s bearer credential upstream. Return `Cache-Control: no-store` even on errors. Test denied routes, expired refresh and logout racing renewal. Logout atomically removes only the matching session and sends no `Set-Cookie` that could erase a newer login. |
| [GET /.well-known/assetlinks.json](../../web/src/app/.well-known/assetlinks.json/route.ts) | Production Android application ID and certificate fingerprints must match the distributed signed app. |
| [GET /auth/android/callback](../../web/src/app/auth/android/callback/route.ts) | Android App Link target with browser recovery when handoff fails. Never log the authorization code or present it as a credential to copy. |

### Message and field conventions

Read annotated limits together with each service's validations in [membership](membership.md), [marketplace](marketplace.md) and [staff operations](trust-operations.md). The record register below uses Java field types and declaration names. `!` marks explicit nonblank or non-null validation, brackets indicate declared bounds, and “format” indicates a declared pattern. A missing annotation does not guarantee optionality. Nested fields inherit the enclosing context. Record shapes are references for tests, never an entitlement to all fields.

- Registration and hosted setup require a public member ID of 3–64 characters. The character set is letters A–Z or a–z, digits, dot, underscore or hyphen. Store it in lowercase. Invitations require the public handle in `targetUserId`. Contact requests and checks use the same rule in `ownerUserId`. Never send an account UUID as a substitute. The direct registration password requires upper and lower case and a digit. [Identity policy target](governance.md)
- For general search, text and location are limited to 160 characters each, category to 64, rating to 0–5 and limit to 1–50, default 20. Default status is posted. Discover uses 100 for query, 64 for category and 160 for area. Search requires a full geographic triple if supplied. Latitude is −90 to 90, longitude −180 to 180 and radius 1–100 km. Creation uses a coordinate pair. Newest is the default Discover order.
- Profiles return `ratingAverage=null` and `ratingCount=0`. Job records return `seekerRating=null` on creation, lookup and search. Omit `minSeekerRating` or set it to zero to include unrated owners. A valid positive minimum returns an empty list after request validation. See [REP-001](marketplace.md#reviews-and-reputation).
- Discover defaults to 20 items and personal job lists to 25. Both accept 1–50. People defaults to 20, caps search at 20 and relationship pages at 50. Connection, consent and alert histories default to 50 and clamp supplied limits to 1–100. Member media RPC lists treat zero as the default 50 and cap at 100. Verification list limit is 1–100, default 50. Moderation pages default to 50 with a maximum of 100. Timeline limit is 1–200 per section, default 50. Bind continuations to the staff identity, list and filter scope. Discard cursors when changing subjects, sections or filters. Preserve the distinction between a null continuation and a partial result.
- Phone validation on profile or registration accepts a leading plus or digit followed by digits, whitespace or hyphens within the declared bounds. It provides no proof of ownership. Accept only the four supported contact field keys. Treat each purpose and free-form note as private input. A verification decision must be approved or rejected.

## HTTP field register

### Authentication and availability

| Record and source | Declared fields and constraints |
|---|---|
| [AuthController.VerificationNotice](../../api-java/src/main/java/com/illamhelp/api/auth/AuthController.java#L87) | `code` String |
| [AuthController.LoginRequest](../../api-java/src/main/java/com/illamhelp/api/auth/AuthController.java#L89) | `username` ! [Size(min = 3 max = 120)] String, `password` ! [Size(min = 8 max = 128)] String, `otp` format String |
| [AuthController.RefreshRequest](../../api-java/src/main/java/com/illamhelp/api/auth/AuthController.java#L95) | `refreshToken` ! String, `staff` Boolean |
| [AuthController.LogoutResponse](../../api-java/src/main/java/com/illamhelp/api/auth/AuthController.java#L98) | `success` boolean |
| [AuthController.RegisterRequest](../../api-java/src/main/java/com/illamhelp/api/auth/AuthController.java#L101) | `username` ! [Size(min = 3 max = 64)] format String, `password` ! [Size(min = 8 max = 128)] format String, `firstName` ! [Size(min = 2 max = 80)] String, `lastName` [Size(max = 80)] String, `email` ! email [Size(max = 120)] String, `phone` [Size(min = 8 max = 20)] format String, `userType` String, `acceptedTermsVersion` ! String, `acceptedPrivacyPolicyVersion` ! String, `acceptedLegalAt` ! String, `acceptanceSource` ! String |
| [KeycloakAuthService.AuthSession](../../api-java/src/main/java/com/illamhelp/api/auth/KeycloakAuthService.java#L420) | `userId` String, `publicUserId` String, `username` String, `userType` String, `roles` List&lt;String&gt;, `accessToken` String, `expiresIn` Long, `refreshToken` String, `refreshExpiresIn` Long, `tokenType` String, `scope` String |
| [MemberOnboarding.Status](../../api-java/src/main/java/com/illamhelp/api/auth/MemberOnboarding.java#L218) | `complete` boolean, `termsVersion` String, `privacyPolicyVersion` String |
| [MemberOnboarding.Request](../../api-java/src/main/java/com/illamhelp/api/auth/MemberOnboarding.java#L220) | `username` ! [Size(min = 3 max = 64)] format String, `firstName` ! [Size(min = 2 max = 80)] String, `lastName` [Size(max = 80)] String, `acceptedTermsVersion` ! String, `acceptedPrivacyPolicyVersion` ! String |
| [AccountDeletionController.Confirmation](../../api-java/src/main/java/com/illamhelp/api/auth/AccountDeletionController.java#L26) | `text` String |
| [AccountDeletionController.Receipt](../../api-java/src/main/java/com/illamhelp/api/auth/AccountDeletionController.java#L27) | `accepted` boolean |
| [AuthenticatedUser](../../api-java/src/main/java/com/illamhelp/api/common/AuthenticatedUser.java#L5) | `userId` String, `publicUserId` String, `roles` List&lt;String&gt;, `userType` String, `tokenSubject` String |
| [HealthController.HealthResponse](../../api-java/src/main/java/com/illamhelp/api/health/HealthController.java#L72) | `status` String, `service` String, `timestamp` String, `dependencyStatus` String |
| [ApiExceptionHandler.ApiErrorPayload](../../api-java/src/main/java/com/illamhelp/api/common/ApiExceptionHandler.java#L96) | `statusCode` int, `message` Object, `error` String, `code` String |

### Profiles, verification and alerts

| Record and source | Declared fields and constraints |
|---|---|
| [ProfilesController.SubmitVerificationRequest](../../api-java/src/main/java/com/illamhelp/api/profiles/ProfilesController.java#L89) | `documentType` ! [Size(max = 50)] String, `documentMediaIds` ! [Size(min = 1)] List&lt;! format String&gt;, `notes` [Size(max = 500)] String |
| [ProfilesService.UpdateProfileRequest](../../api-java/src/main/java/com/illamhelp/api/profiles/ProfilesService.java#L302) | `firstName` [Size(min = 2 max = 80)] String, `lastName` [Size(max = 80)] String, `city` [Size(max = 80)] String, `area` [Size(max = 80)] String, `serviceCategories` [Size(max = 20)] String[], `email` email [Size(max = 120)] String, `phone` [Size(min = 8 max = 20)] format String, `alternatePhone` [Size(min = 8 max = 20)] format String, `fullAddress` [Size(min = 5 max = 240)] String, `editToken` required [Size(max = 36)] String, `clearFields` [Size(max = 7)] List&lt;String&gt;, `sharingToken` [Size(max = 128)] String |
| [ProfilesService.SharingRecipient](../../api-java/src/main/java/com/illamhelp/api/profiles/ProfilesService.java#L318) | `userId` String, `fields` List&lt;String&gt; |
| [ProfilesService.SharingPage](../../api-java/src/main/java/com/illamhelp/api/profiles/ProfilesService.java#L319) | `items` List&lt;SharingRecipient&gt;, `nextCursor` String, `sharingToken` String, `editToken` String |
| [ProfilesService.ProfileContact](../../api-java/src/main/java/com/illamhelp/api/profiles/ProfilesService.java#L321) | `email` String, `phone` String, `alternatePhone` String, `fullAddress` String, `emailMasked` String, `phoneMasked` String |
| [ProfilesService.ProfileRecord](../../api-java/src/main/java/com/illamhelp/api/profiles/ProfilesService.java#L325) | `userId` String, `firstName` String, `lastName` String, `displayName` String, `city` String, `area` String, `serviceCategories` String[], `ratingAverage` Double, `ratingCount` Integer, `verified` Boolean, `contact` ProfileContact, `visibility` Map&lt;String,Boolean&gt;, `editToken` String |
| [ProfilesService.DashboardMetrics](../../api-java/src/main/java/com/illamhelp/api/profiles/ProfilesService.java#L330) | `totalJobs` int, `totalConnections` int, `pendingConnections` int, `consentRequests` int, `activeConsentGrants` int, `totalMedia` int |
| [ProfilesService.RecentJobRecord](../../api-java/src/main/java/com/illamhelp/api/profiles/ProfilesService.java#L334) | `id` String, `title` String, `category` String, `status` String, `locationText` String, `createdAt` String |
| [ProfilesService.DashboardResponse](../../api-java/src/main/java/com/illamhelp/api/profiles/ProfilesService.java#L338) | `profile` ProfileRecord, `metrics` DashboardMetrics, `recentJobs` List&lt;RecentJobRecord&gt; |
| [VerificationService.VerificationRecord](../../api-java/src/main/java/com/illamhelp/api/profiles/VerificationService.java#L170) | `id` String, `userId` String, `documentMediaIds` List&lt;String&gt;, `documentType` String, `notes` String, `status` String, `reviewerUserId` String, `reviewerNotes` String, `reviewedAt` String, `createdAt` String, `updatedAt` String |
| [VerificationService.VerificationPage](../../api-java/src/main/java/com/illamhelp/api/profiles/VerificationService.java#L175) | `items` List&lt;VerificationRecord&gt;, `limit` int, `nextCursor` String, `total` long |
| [NotificationService.NotificationRecord](../../api-java/src/main/java/com/illamhelp/api/notifications/NotificationService.java#L100) | `id` String, `userId` String, `type` String, `title` String, `body` String, `data` Map&lt;String,Object&gt;, `read` boolean, `readAt` String, `createdAt` String |
| [NotificationService.NotificationListResponse](../../api-java/src/main/java/com/illamhelp/api/notifications/NotificationService.java#L112) | `items` List&lt;NotificationRecord&gt;, `limit` int, `nextCursor` String, `unreadCount` int |
| [NotificationService.UnreadCountResponse](../../api-java/src/main/java/com/illamhelp/api/notifications/NotificationService.java#L115) | `unreadCount` int |
| [NotificationService.UpdatedCountResponse](../../api-java/src/main/java/com/illamhelp/api/notifications/NotificationService.java#L118) | `updated` int |

### Jobs and personal lists

| Record and source | Declared fields and constraints |
|---|---|
| [JobListsController.Paging](../../api-java/src/main/java/com/illamhelp/api/jobs/JobListsController.java#L19) | `limit` Integer, `cursor` String |
| [JobListsController.Discover](../../api-java/src/main/java/com/illamhelp/api/jobs/JobListsController.java#L20) | `q` String, `category` String, `area` String, `latitude` Double, `longitude` Double, `radiusKm` Double, `limit` Integer, `cursor` String, `sort` String |
| [JobLists.Card](../../api-java/src/main/java/com/illamhelp/api/jobs/JobLists.java#L35) | `id` UUID, `title` String, `category` String, `locationLabel` String, `status` String, `visibility` String, `createdAt` Instant, `action` String, `reason` String |
| [JobLists.Posted](../../api-java/src/main/java/com/illamhelp/api/jobs/JobLists.java#L43) | `job` Card, `applicantCount` Long |
| [JobLists.Application](../../api-java/src/main/java/com/illamhelp/api/jobs/JobLists.java#L44) | `id` UUID, `status` String, `createdAt` Instant, `job` Card |
| [JobLists.Page](../../api-java/src/main/java/com/illamhelp/api/jobs/JobLists.java#L40) | `items` List&lt;T&gt;, `limit` int, `nextCursor` String |
| [JobLists.DiscoverPage](../../api-java/src/main/java/com/illamhelp/api/jobs/JobLists.java#L46) | `items` List&lt;Card&gt;, `limit` int, `nextCursor` String, `partial` boolean, `sort` String, `recommendedAvailable` boolean, `asOf` Instant |
| [JobsService.SearchJobsRequest](../../api-java/src/main/java/com/illamhelp/api/jobs/JobsService.java#L98) | `q` String, `category` String, `locationText` String, `minSeekerRating` Double, `statuses` String, `visibility` String, `latitude` Double, `longitude` Double, `radiusKm` Double, `limit` Integer |
| [JobsService.JobRecord](../../api-java/src/main/java/com/illamhelp/api/jobs/JobsService.java#L111) | `id` String, `seekerUserId` String, `category` String, `title` String, `description` String, `locationText` String, `locationLatitude` Double, `locationLongitude` Double, `seekerRating` Double, `visibility` String, `status` String, `assignedProviderUserId` String, `acceptedApplicationId` String, `assignmentRevokeUntil` String, `serverNow` String, `createdAt` String, `updatedAt` String |
| [JobsService.ApplicationRecord](../../api-java/src/main/java/com/illamhelp/api/jobs/JobsService.java#L117) | `id` String, `jobId` String, `providerUserId` String, `status` String, `message` String, `createdAt` String, `updatedAt` String |
| [ApplicantRoster.Page](../../api-java/src/main/java/com/illamhelp/api/jobs/ApplicantRoster.java#L20) | `items` List&lt;JobsService.ApplicationRecord&gt;, `total` long, `nextCursor` nullable String, `limit` int |
| [JobsService.CreateJobRequest](../../api-java/src/main/java/com/illamhelp/api/jobs/JobsService.java#L622) | `category` ! [Size(min = 2 max = 64)] String, `title` ! [Size(min = 4 max = 120)] String, `description` ! [Size(min = 10 max = 1000)] String, `locationText` ! [Size(min = 2 max = 160)] String, `locationLabel` [Size(max = 160)] String, `visibility` ! format String, `locationLatitude` Double, `locationLongitude` Double |
| [JobsService.ApplyJobRequest](../../api-java/src/main/java/com/illamhelp/api/jobs/JobsService.java#L633) | `message` [Size(min = 4 max = 500)] String |
| [JobsService.ReasonRequest](../../api-java/src/main/java/com/illamhelp/api/jobs/JobsService.java#L636) | `reason` [Size(min = 2 max = 240)] String |
| [JobsService.CancelBookingRequest](../../api-java/src/main/java/com/illamhelp/api/jobs/JobsService.java#L639) | `applicationId` UUID, `reason` [Size(min = 2 max = 240)] String |
| [JobsService.RevokeAssignmentRequest](../../api-java/src/main/java/com/illamhelp/api/jobs/JobsService.java#L642) | `applicationId` ! UUID, `reason` [Size(min = 2 max = 240)] String |

### People and contact decisions

| Record and source | Declared fields and constraints |
|---|---|
| [PeopleController.Search](../../api-java/src/main/java/com/illamhelp/api/connections/PeopleController.java#L25) | `q` [Size(max = 120)] String, `area` [Size(max = 120)] String, `widerArea` [Size(max = 120)] String, `limit` [Min(1)] [Max(20)] Integer, `cursor` [Size(max = 128)] String |
| [PeopleController.Paging](../../api-java/src/main/java/com/illamhelp/api/connections/PeopleController.java#L27) | `limit` [Min(1)] [Max(50)] Integer, `cursor` [Size(max = 128)] String |
| [PeopleDirectory.Member](../../api-java/src/main/java/com/illamhelp/api/connections/PeopleDirectory.java#L31) | `userId` String, `displayName` String, `locationLabel` String, `serviceCategories` List&lt;String&gt;, `action` String, `invitationId` UUID |
| [PeopleDirectory.Relationship](../../api-java/src/main/java/com/illamhelp/api/connections/PeopleDirectory.java#L33) | `id` String, `invitationId` String, `userAId` String, `userBId` String, `requestedByUserId` String, `status` String, `requestedAt` String, `decidedAt` String, `displayName` String, `locationLabel` String, `serviceCategories` List&lt;String&gt; |
| [PeopleDirectory.Page](../../api-java/src/main/java/com/illamhelp/api/connections/PeopleDirectory.java#L35) | `items` List&lt;T&gt;, `limit` int, `nextCursor` String, `asOf` Instant, `partial` boolean |
| [ConnectionsController.ConnectionRequest](../../api-java/src/main/java/com/illamhelp/api/connections/ConnectionsController.java#L91) | `targetUserId` ! [Size(min = 3 max = 64)] public handle String |
| [ConnectionsController.MemberBlockRequest](../../api-java/src/main/java/com/illamhelp/api/connections/ConnectionsController.java#L86) | `targetUserId` ! [Size(min = 3 max = 64)] public handle String |
| [ConnectionsController.MemberBlockResponse](../../api-java/src/main/java/com/illamhelp/api/connections/ConnectionsController.java#L89) | `status` String, blocked |
| [SafetyReportsController.SafetyReport](../../api-java/src/main/java/com/illamhelp/api/profiles/SafetyReportsController.java#L54) | `subjectType` ! member, job, media or interaction. `subjectId` ! public handle of 3–64 characters or UUID. `reason` ! harassment, fraud, privacy, threat or other. `details` optional nonblank String up to 500 characters. |
| [SafetyReportsController.SafetyReceipt](../../api-java/src/main/java/com/illamhelp/api/profiles/SafetyReportsController.java#L62) | `id` case UUID String, `status` received, `createdAt` UTC instant String |
| [SafetyReportsController.SafetyReceiptPage](../../api-java/src/main/java/com/illamhelp/api/profiles/SafetyReportsController.java#L63) | `items` List of up to five SafetyReceipt records, `nextCursor` opaque String or null at the end |
| [ConnectionsService.ConnectionRecord](../../api-java/src/main/java/com/illamhelp/api/connections/ConnectionsService.java#L195) | `id` String, `invitationId` String, `userAId` String, `userBId` String, `requestedByUserId` String, `status` String, `requestedAt` String, `decidedAt` String |
| [ConnectionsService.ConnectionListResponse](../../api-java/src/main/java/com/illamhelp/api/connections/ConnectionsService.java#L200) | `items` List&lt;ConnectionRecord&gt;, `limit` int, `nextCursor` String |
| [ConsentController.RequestAccessRequest](../../api-java/src/main/java/com/illamhelp/api/consent/ConsentController.java#L129) | `ownerUserId` ! [Size(min = 3 max = 64)] public handle String, `connectionId` ! format String, `requestedFields` ! [Size(min = 1 max = 4)] List&lt;! format String&gt;, `purpose` ! [Size(min = 3 max = 200)] String |
| [ConsentController.GrantAccessRequest](../../api-java/src/main/java/com/illamhelp/api/consent/ConsentController.java#L139) | `grantedFields` ! [Size(min = 1 max = 4)] List&lt;! format String&gt;, `expiresAt` String, `purpose` ! [Size(min = 3 max = 200)] String |
| [ConsentController.RevokeAccessRequest](../../api-java/src/main/java/com/illamhelp/api/consent/ConsentController.java#L148) | `reason` ! [Size(min = 3 max = 300)] String |
| [ConsentController.CanViewRequest](../../api-java/src/main/java/com/illamhelp/api/consent/ConsentController.java#L151) | `ownerUserId` ! [Size(min = 3 max = 64)] public handle String, `field` ! format String |
| [ConsentService.ConsentPage](../../api-java/src/main/java/com/illamhelp/api/consent/ConsentService.java#L345) | `items` List&lt;T&gt;, `limit` int, `nextCursor` String |
| [ConsentService.CanViewResponse](../../api-java/src/main/java/com/illamhelp/api/consent/ConsentService.java#L363) | `allowed` boolean |
| [ConsentService.AccessRequestRecord](../../api-java/src/main/java/com/illamhelp/api/consent/ConsentService.java#L366) | `id` String, `requesterUserId` String, `ownerUserId` String, `connectionId` String, `requestedFields` List&lt;String&gt;, `purpose` String, `status` String, `createdAt` String, `resolvedAt` String or null |
| [ConsentService.GrantRecord](../../api-java/src/main/java/com/illamhelp/api/consent/ConsentService.java#L371) | `id` String, `accessRequestId` String, `ownerUserId` String, `granteeUserId` String, `connectionId` String, `grantedFields` List&lt;String&gt;, `purpose` String, `status` String, `grantedAt` String, `expiresAt` String, `revokedAt` String, `revokeReason` String |

### Staff oversight

| Record and source | Declared fields and constraints |
|---|---|
| [AdminOversightController.TimelineRequest](../../api-java/src/main/java/com/illamhelp/api/audit/AdminOversightController.java#L164) | `memberId` ! String, `limit` [Min(1)] [Max(200)] Integer, `section` format String, `cursor` String |
| [AdminOversightController.TimelineResponse](../../api-java/src/main/java/com/illamhelp/api/audit/AdminOversightController.java#L168) | `member` MemberRecord, `accessRequests` List&lt;AccessRequestRecord&gt;, `consentGrants` List&lt;ConsentGrantRecord&gt;, `auditEvents` List&lt;AuditTimelineEvent&gt;, `limit` int, `nextAccessRequestsCursor` String, `nextConsentGrantsCursor` String, `nextAuditEventsCursor` String |
| [AdminOversightController.MemberRecord](../../api-java/src/main/java/com/illamhelp/api/audit/AdminOversightController.java#L173) | `userId` String, `publicUserId` String, `role` String, `createdAt` String, `updatedAt` String |
| [AdminOversightController.AccessRequestRecord](../../api-java/src/main/java/com/illamhelp/api/audit/AdminOversightController.java#L176) | `id` String, `requesterUserId` String, `ownerUserId` String, `requestedFields` Object, `purpose` String, `status` String, `createdAt` String, `resolvedAt` String |
| [AdminOversightController.ConsentGrantRecord](../../api-java/src/main/java/com/illamhelp/api/audit/AdminOversightController.java#L180) | `id` String, `ownerUserId` String, `granteeUserId` String, `grantedFields` Object, `purpose` String, `status` String, `grantedAt` String, `expiresAt` String, `revokedAt` String, `revokeReason` String |
| [AdminOversightController.AuditTimelineEvent](../../api-java/src/main/java/com/illamhelp/api/audit/AdminOversightController.java#L184) | `id` String, `eventType` String, `purpose` String, `actorUserId` String, `targetUserId` String, `metadata` Object, `createdAt` String |
| [AdminOversightController.VerifyMemberRequest](../../api-java/src/main/java/com/illamhelp/api/audit/AdminOversightController.java#L188) | `verified` ! Boolean |
| [AdminOversightController.BadgeReceipt](../../api-java/src/main/java/com/illamhelp/api/audit/AdminOversightController.java#L191) | `verified` boolean |
| [AdminOversightController.VerificationListRequest](../../api-java/src/main/java/com/illamhelp/api/audit/AdminOversightController.java#L196) | `status` format String, `limit` [Min(1)] [Max(100)] Integer, `cursor` String, `query` [Size(max = 100)] String, `newestFirst` Boolean |
| [AdminOversightController.VerificationReviewRequest](../../api-java/src/main/java/com/illamhelp/api/audit/AdminOversightController.java#L202) | `decision` ! format String, `notes` [Size(max = 1000)] well-formed text without NUL |

## Media RPCs and direct transfer

The [protobuf file](../../api-java/src/main/protobuf/media/media.proto) owns field numbers, enum numbers and wire types. The [member service](../../api-java/src/main/java/com/illamhelp/api/media/GrpcMediaService.java) and [staff service](../../api-java/src/main/java/com/illamhelp/api/media/GrpcAdminMediaService.java) serve unary RPCs. The [shared client](../../packages/media-client/src/index.ts) uses gRPC-Web through Envoy. Staff methods require current staff authority. “My” queries use the authenticated owner. A successful upload ticket authorizes only the designated private transfer.

| RPC under package `media` | Request fields | Response | Purpose |
|---|---|---|---|
| `MediaService.CreateUploadTicket` | `kind` MediaKind, `content_type` string, `file_size_bytes` int64, `checksum_sha256` string, `original_file_name` string, `purpose` MediaPurpose, `job_id` string | `UploadTicket` | Reserve a purpose-bound upload with size and digest. |
| `MediaService.CompleteUpload` | `media_id` string, `etag` string | `MediaAsset` | Confirm object identity and schedule checks. |
| `MediaService.RequestMediaReview` | `media_id` string | `MediaAsset` | Reopen an eligible technical decision once. |
| `MediaService.ListMyMedia` | `limit` int32, `cursor` string | `MediaPage` | List the owner’s media and review outcomes. |
| `MediaService.ListProfileMedia` | `profile_user_id` string, `limit` int32, `cursor` string | `DownloadableMediaPage` | Resolve the public username and return public owner and profile names only. Check profile audience for approved playback. |
| `MediaService.ListJobMedia` | `job_id` string, `limit` int32, `cursor` string | `DownloadableMediaPage` | Recheck the job audience before playback. |
| `MediaService.ListVerificationDocuments` | `limit` int32, `cursor` string | `MediaPage` | List the owner’s private evidence. |
| `AdminMediaService.ListModerationQueue` | `stage` string, `status` string, `limit` int32, `query` string, `newest_first` bool, `cursor` string, `purpose` string | `ModerationQueuePage` | Filter staff work and expose decision evidence. |
| `AdminMediaService.GetModerationDetails` | `media_id` string, `verification_request_id` string | `ModerationDetails` | Private documents require an active matching request. Return an empty preview when safety evidence is missing. Audit issuance and withholding separately. |
| `AdminMediaService.ProcessModerationJobs` | `limit` int32 | `ProcessModerationJobsResponse` | Run up to 20 checks on the scanner workload, default 10. |
| `AdminMediaService.ReviewMedia` | `media_id` string, `decision` string, `reason_code` string, `notes` string, `reviewed_sha256` string | `MediaAsset` | Apply a permitted decision with evidence and reason. |

| Response or nested record | Available fields |
|---|---|
| `UploadTicket` | `upload_url` string, `expires_at` string, `required_headers` map&lt;string, string&gt;, `media_id` string, `bucket_name` string, `object_key` string |
| `MediaAsset` | `id` string, `owner_user_id` string, `profile_user_id` string, `job_id` string, `kind` MediaKind, `purpose` MediaPurpose, `bucket_name` string, `object_key` string, `content_type` string, `file_size_bytes` int64, `checksum_sha256` string, `state` MediaState, `created_at` string, `updated_at` string, `rejection_reason_code` string, `rejection_message` string, `appeal_eligible` bool |
| `DownloadableMedia` | `id` string, `owner_user_id` string, `profile_user_id` string, `job_id` string, `kind` MediaKind, `purpose` MediaPurpose, `content_type` string, `file_size_bytes` int64, `state` MediaState, `created_at` string, `updated_at` string, `download_url` string, `download_url_expires_at` string |
| `MediaPage` | `items` repeated MediaAsset, `limit` int32, `next_cursor` string |
| `DownloadableMediaPage` | `items` repeated DownloadableMedia, `limit` int32, `next_cursor` string |
| `ModerationQueueItem` | `moderation_job_id` string, `media_id` string, `stage` string, `status` string, `reason_code` string, `moderation_created_at` string, `media_state` MediaState, `owner_user_id` string, `kind` MediaKind, `purpose` MediaPurpose, `content_type` string, `file_size_bytes` int64, `owner_display_name` string |
| `ModerationQueuePage` | `items` repeated ModerationQueueItem, `limit` int32, `next_cursor` string, `total` int64 |
| `ModerationMedia` | `id` string, `owner_user_id` string, `profile_user_id` string, `job_id` string, `kind` MediaKind, `purpose` MediaPurpose, `bucket_name` string, `object_key` string, `content_type` string, `file_size_bytes` int64, `checksum_sha256` string, `state` MediaState, `moderation_reason_codes` repeated string, `ai_scores_json` string, `created_at` string, `updated_at` string, `preview_url` string, `preview_url_expires_at` string |
| `ModerationJob` | `id` string, `media_asset_id` string, `stage` string, `status` string, `assigned_moderator_user_id` string, `reason_code` string, `details_json` string, `created_at` string, `completed_at` string |
| `ModerationDetails` | `media` ModerationMedia, `moderation_jobs` repeated ModerationJob |
| `ProcessModerationJobsResponse` | `selected` int32, `processed` int32, `technical_approved` int32, `technical_rejected` int32, `ai_completed` int32, `errors` int32 |

An unspecified protobuf enum value is not a business decision. Reject invalid input and require an explicit approved state for playback. Exact object keys, signed URLs and verification evidence require protection even when a response type admits them. Verify duration, signed headers, retry behavior and byte-range delivery against the [media requirements](trust-operations.md).

## Storage vocabulary

The [fresh-install schema](../../infra/db/migrations/V0001__baseline.sql) owns exact column constraints, keys, functions and indexes. Stored values include reserved or unreachable states. Only transitions in the workflow annexes are product actions. The schema reserves the profile rating columns and rejects any score or nonzero review count.

| Domain | Allowed stored values |
|---|---|
| `user_role` | `both`, `seeker`, `provider`, `admin`, `support` |
| `job_status` | `posted`, `accepted`, `in_progress`, `completed`, `payment_done`, `payment_received`, `closed`, `cancelled` |
| `job_visibility` | `public`, `connections_only` |
| `application_status` | `applied`, `shortlisted`, `accepted`, `rejected`, `withdrawn`, `cancelled` |
| `connection_status` | `pending`, `accepted`, `declined`, `blocked` |
| `pii_request_status` | `pending`, `approved`, `rejected`, `cancelled`, `closed` |
| `pii_grant_status` | `active`, `revoked` |
| `media_kind` | `image`, `video` |
| `media_purpose` | `profile`, `job`, `verification_document` |
| `media_state` | `uploaded`, `scanning`, `ai_reviewed`, `human_review_pending`, `approved`, `rejected`, `appeal_pending`, `appeal_resolved` |
| `moderation_stage` | `technical_validation`, `ai_review`, `human_review` |
| `moderation_status` | `pending`, `running`, `approved`, `rejected`, `error` |
| `verification_status` | `pending`, `under_review`, `approved`, `rejected` |
| `notification_type` | `job_application_received`, `job_application_accepted`, `job_application_rejected`, `job_application_cancelled`, `job_assignment_revoked`, `job_payment_done`, `job_payment_received`, `job_booking_closed`, `job_booking_started`, `job_booking_completed`, `job_booking_cancelled`, `connection_request_received`, `connection_request_accepted`, `connection_request_declined`, `verification_approved`, `verification_rejected`, `consent_request_received`, `consent_request_declined`, `consent_request_withdrawn`, `consent_grant_received`, `consent_grant_revoked`, `media_approved`, `media_rejected`, `system_announcement` |

### Authoritative and derived records

Each link opens the defining table. This abbreviated dictionary names every stored column. An arrow marks a foreign-key target. Unique keys, ranges, nullable fields, deletion effects and defaults are defined at the linked line. A logical relationship inside an array, JSON body or retained identifier still needs application-side reconciliation.

| Record | Business purpose | Fields and relationships |
|---|---|---|
| [users](../../infra/db/migrations/V0001__baseline.sql#L64) | Identity, account role, public username and identity verification flag. | `id`, `role`, `username`, `email_masked`, `phone_masked`, `verified`, `created_at`, `updated_at` |
| [policy_acceptances](../../infra/db/migrations/V0001__baseline.sql#L75) | Evidence of terms and privacy notices by member, document and accepted version. | `id`, `user_id` → users, `document_type`, `version`, `accepted_at`, `source`, `metadata`, `created_at` |
| [profiles](../../infra/db/migrations/V0001__baseline.sql#L87) | One personal and service profile per subject. Protect contact ciphertext and derived masks. Enforce a null rating average and zero count. | `id`, `user_id` → users, `first_name`, `last_name`, `city`, `area`, `service_categories`, `rating_average`, `rating_count`, `pii_email_encrypted`, `pii_phone_encrypted`, `pii_alternate_phone_encrypted`, `pii_full_address_encrypted`, `edit_token`, `created_at`, `updated_at` |
| [command_receipts](../../infra/db/migrations/V0001__baseline.sql#L106) | Prevent duplicate actions within a scoped retry window. | `actor_id` → users, `operation`, `command_key`, `payload_hash`, `resource_id`, `expires_at` |
| [invitation_pressure](../../infra/db/migrations/V0001__baseline.sql#L117) | Limit invitations per recipient and time window. | `recipient_id` → users, `window_start`, `received` |
| [jobs](../../infra/db/migrations/V0001__baseline.sql#L123) | Household request, audience and current booking state. Optional stored budget bounds must be finite, nonnegative and ordered. | `id`, `seeker_user_id` → users, `category`, `title`, `description`, `location_text`, `search_vector`, `location_label`, `location_latitude`, `location_longitude`, `budget_min`, `budget_max`, `discover_trade`, `discover_area`, `discover_words`, `status`, `visibility`, `assigned_provider_user_id` → users, `accepted_application_id` → job_applications, `shortlist_changed_at` (private paging), `created_at`, `updated_at` |
| [job_applications](../../infra/db/migrations/V0001__baseline.sql#L161) | One application per worker and job. The database assigns an internal intake order to keep later arrivals out of existing pages, even with tied or backdated creation times. | `id`, `intake_order`, `job_id` → jobs, `provider_user_id` → users, `status`, `message`, `created_at`, `updated_at` |
| [connections](../../infra/db/migrations/V0001__baseline.sql#L200) | One relationship per pair. A direct block creates no invitation delivery. Block attribution stays private. | `id`, `invitation_id`, `user_a_id` → users, `user_b_id` → users, `requested_by_user_id` → users, `status`, `blocked_by_user_id` → users, `requested_at`, `decided_at` |
| [safety_reports](../../infra/db/migrations/V0001__baseline.sql#L225) | Confidential intake with encrypted, unverified reference and optional note. Reporter deletion cascades. No subject foreign key, notification or automatic enforcement. | `id`, `reporter_id` → users, `subject_type`, `subject_encrypted`, `reason`, `details_encrypted`, `created_at` |
| [pii_access_requests](../../infra/db/migrations/V0001__baseline.sql#L236) | Private request for selected contact fields. | `id`, `requester_user_id` → users, `owner_user_id` → users, `connection_id` → connections, `requested_fields`, `purpose`, `status`, `created_at`, `resolved_at` |
| [pii_consent_grants](../../infra/db/migrations/V0001__baseline.sql#L255) | Directional, revocable permission under a connection. | `id`, `access_request_id` → pii_access_requests, `owner_user_id` → users, `grantee_user_id` → users, `connection_id` → connections, `granted_fields`, `status`, `purpose`, `granted_at`, `expires_at`, `revoked_at`, `revoke_reason` |
| [media_assets](../../infra/db/migrations/V0001__baseline.sql#L281) | Private object reference and intended parent or verification purpose. | `id`, `owner_user_id` → users, `profile_user_id` → users, `job_id` → jobs, `purpose`, `kind`, `bucket_name`, `object_key`, `content_type`, `file_size_bytes`, `checksum_sha256`, `state`, `completion_etag`, `contact_second`, `screened_sha256`, `screened_etag`, `review_bucket`, `review_key`, `review_version`, `review_sha256`, `review_content_type`, `review_size_bytes`, `upload_cleanup_after`, `upload_cleanup_token`, `ai_scores`, `moderation_reason_codes`, `created_at`, `updated_at` |
| [media_copy_staging](../../infra/db/migrations/V0001__baseline.sql#L335) | Durable reservation for a review copy until binding or cleanup after worker interruption. | `object_key`, `bucket_name`, `cleanup_after`, `abandoned` |
| [moderation_jobs](../../infra/db/migrations/V0001__baseline.sql#L343) | Checks, retry and reviewer evidence for an asset. | `id`, `media_asset_id` → media_assets, `stage`, `status`, `screening_lease_token`, `screening_lease_until`, `screening_attempts`, `screening_available_at`, `assigned_moderator_user_id` → users, `reason_code`, `details`, `created_at`, `completed_at` |
| [audit_events](../../infra/db/migrations/V0001__baseline.sql#L359) | Accountability events with restricted metadata. | `id`, `actor_user_id` → users, `target_user_id` → users, `event_type`, `purpose`, `metadata`, `created_at` |
| [internal_event_outbox](../../infra/db/migrations/V0001__baseline.sql#L369) | Durable pending, published or failed delivery. | `id`, `event_name`, `actor_user_id` → users, `payload_protobuf`, `payload_json`, `headers`, `status`, `attempt_count`, `last_error`, `delivery_order`, `available_at`, `lease_token`, `aggregate_key`, `created_at`, `published_at` |
| [job_search_heads](../../infra/db/migrations/V0001__baseline.sql#L390) | Ordered per-job projection revisions retained across deletion. | `job_id`, `revision` |
| [job_search_delivery_failures](../../infra/db/migrations/V0001__baseline.sql#L421) | Inspect and repair failed projection deliveries. | `stream_sequence`, `job_id`, `reason`, `failed_at` |
| [verification_requests](../../infra/db/migrations/V0001__baseline.sql#L428) | Private identity submission with logical document links and decision. | `id`, `user_id` → users, `document_media_ids`, `document_type`, `notes`, `status`, `reviewer_user_id` → users, `reviewer_notes`, `reviewed_at`, `created_at`, `updated_at` |
| [notifications](../../infra/db/migrations/V0001__baseline.sql#L442) | Recipient-specific alert history and read state. | `id`, `user_id` → users, `type`, `title`, `body`, `data`, `read`, `read_at`, `created_at` |
| [connection_search_documents](../../infra/db/migrations/V0001__baseline.sql#L454) | Derived discoverable profile fields for People. | `user_id` → users, `display_name`, `location_label`, `places`, `service_categories`, `updated_at` |
| [discover_aliases](../../infra/db/migrations/V0001__baseline.sql#L532) | Curated matching vocabulary across terms and scripts. | `kind`, `alias`, `canonical` |
| [job_discover_postings](../../infra/db/migrations/V0001__baseline.sql#L626) | Bounded retrieval by job and source. | `kind`, `term`, `created_at`, `job_id` → jobs |
| [account_deletions](../../infra/db/migrations/V0001__baseline.sql#L724) | Deleted subject fence, progress, lease and retry checkpoints. | `subject_hash`, `user_id`, `requested_at`, `available_at`, `identity_erased`, `cursor_bucket`, `cursor_key`, `first_pass_finished`, `lease_token`, `lease_until`, `completed_at` |
| [account_deletion_targets](../../infra/db/migrations/V0001__baseline.sql#L741) | External object and index cleanup work. | `subject_hash` → account_deletions, `bucket`, `object_key` |
| [people_name_postings](../../infra/db/migrations/V0001__baseline.sql#L772) | Directory retrieval by member name. | `source`, `place`, `term`, `user_id` → connection_search_documents |
| [people_worker_postings](../../infra/db/migrations/V0001__baseline.sql#L779) | Directory retrieval by trade and place. | `source`, `term`, `place`, `user_id` → connection_search_documents |

The [job_search_projection](../../infra/db/migrations/V0001__baseline.sql#L396) view emits a limited public, posted document or inactive tombstone for each head. The [people_public_members](../../infra/db/migrations/V0001__baseline.sql#L813) view selects member roles and excludes deletion markers. Functions that use it must still apply viewer visibility and block rules. Search fields on jobs are supplemented by [derived posting fields](../../infra/db/migrations/V0001__baseline.sql#L556). [Distance functions](../../infra/db/migrations/V0001__baseline.sql#L877) share the 6,371 km spherical radius and one-micrometre boundary allowance between search and Discover. Match results against the original record before returning a decision.

## Integration and background work

| ID | State | Producer, consumer and required boundary | Verification |
|---|---|---|---|
| INT-007 | Built | Spring, PostgreSQL and the committed outbox send `internal.jobs.changed` with the job UUID as a protobuf StringValue. The search consumer rereads the authoritative projection for each registered target. | Commit, roll back, reorder, duplicate, delete and rebuild. Older writes cannot revive deleted or restricted jobs. [Relay and rebuild](../PROTOBUF_INTERNAL_EVENTS.md) |
| INT-008 | Built | `internal.media.upload_ticket_issued` and `internal.media.upload_completed` carry a [MediaChanged](../../proto/internal/events/media_events.proto) UUID. The original transaction enqueues work. | Replaying an event must never create duplicate moderation or notifications. Handlers commit deduplication with side effects before acknowledgment. |
| INT-009 | Partial | [ConsentAccessCheckedEvent](../../proto/internal/events/consent_events.proto) declares an event shape. The [decision path](../../api-java/src/main/java/com/illamhelp/api/consent/ConsentService.java) records audits. A live subscriber or additional transmission of personal context cannot be inferred from this schema. | Document intended subscriber, necessity, minimization, retention and delivery tests before enabling any further transmission. Remove unneeded definitions during contract cleanup. |
| INT-010 | Partial | Keycloak issues credentials, Redis holds hosted sessions, OPA evaluates contact disclosure. The optional OpenSearch index can provide candidates. Browser and native clients use scoped credentials and never contact privileged control interfaces. | Interrupt each dependency separately. Withhold protected fields when the permission check fails. Ensure password reset, session refresh, role removal, issuer checks and signed-out state work on real hosts. [Client timeouts](../../api-java/src/main/java/com/illamhelp/api/config/ClientConfig.java) |
| INT-011 | Partial | Direct storage requests use a constrained signed PUT or GET. The scanner reads quarantined bytes outside the database transaction. Cleanup processes incomplete uploads and account erasures independently. | Exercise storage denial, wrong checksum, changed job authorization, expiry, byte ranges, stale leases, stale versions and service restart. Keep identification files out of public content processing. [Object service](../../api-java/src/main/java/com/illamhelp/api/storage/StorageService.java) |
| INT-012 | Required | Route member email through an approved authenticated sender. Keep recovery URLs short-lived, redact message logs, handle failed delivery and limit resends. Publish optional analytics only for authorized purposes and through a noncritical path. | Delivery to a real test inbox, reset replay denial, bounce and dependency outage exercises, zero optional traffic before opt-in. [Hosted status](../IDENTITY.md) |
| INT-013 | Required | Keep public usernames, account UUIDs and hashed deletion markers distinct across the UI, server, SQL, notifications and integrations. Registration, login, session renewal and account reads must never generate, store or return an analytics identifier. Minimize internal owner IDs in public-facing media responses. | Verify that [session responses](../../api-java/src/test/java/com/illamhelp/api/auth/AuthTests.java) and [member identity and storage](../../api-java/src/test/java/com/illamhelp/api/AccessRevocationHttpTest.java) omit analytics identifiers. Test renamed, ambiguous, case-variant and UUID-shaped handles and deleted identities. Compare the authorized peer response with raw [RPC mapping](../../api-java/src/main/java/com/illamhelp/api/media/GrpcMediaMappers.java) and [repository projection](../../api-java/src/main/java/com/illamhelp/api/media/MediaAssetRepository.java). |
| INT-014 | Required | Give every external integration a named owner, interface contract, credential boundary, purpose and transfer inventory, deadline, failure behavior, budget, replacement procedure and recovery test. | Inventory the real deployment. Remove unused privileges. Demonstrate interruption and reactivation without a second charge, lost decision, duplicate notice or privacy downgrade. |

**Refresh rule.** Reconcile the controller mappings, web handlers, RPC definitions, records, events and schema whenever the public contract changes. Include rejected operations in negative tests. Keep test-only clients, demo identities, development docs and bootstrap commands out of production routes and payloads.
