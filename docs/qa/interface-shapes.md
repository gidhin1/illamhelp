# Reviewed API signatures

[Interface register](../brd/contracts.md) · [HTTP and RPC regression check](../../api-java/src/test/java/com/illamhelp/api/ApiBoundaryHttpTest.java) · [Lost responses](mutation-recovery.md)

The isolated Spring contract test generates the OpenAPI document. The deployed API omits the generator and Swagger UI. The test document produces 93 schema shapes and 84 route bindings. It includes eight retired media handlers. Its two parameterised People mappings expand to five operations in the active register. The 89 source record definitions in the BRD include declarations outside this projection. The protobuf descriptor contributes 22 messages, three enums and 11 procedures.

Compare `api-java/target/observed-interfaces.txt` with the lines below on an isolated API test run. A change requires reviewing the affected client requests, validation, audiences, tests and BRD before replacing the corresponding entries. Do not approve by copying the generated file blindly. The check deliberately excludes operation IDs, server addresses, examples and explanatory metadata.

The [Discover card reason](../language/messages.md#discover-and-job-details) carries a match code and optionally the public area or requested radius. The job rejection request uses a separate free-text reason.

A trailing `!` indicates a required OpenAPI parameter or field. A required query record describes its binding, individual fields can remain optional. For RPC, numbers are wire tags and enum values, `[]` marks a repeated field and `?` indicates presence tracking. HTTP status rules, effective permissions, service-side cross-field rules and semantic limits still require the behaviour tests.

```text
Enum MediaKind MEDIA_KIND_UNSPECIFIED=0, MEDIA_KIND_IMAGE=1, MEDIA_KIND_VIDEO=2
Enum MediaPurpose MEDIA_PURPOSE_UNSPECIFIED=0, MEDIA_PURPOSE_PROFILE=1, MEDIA_PURPOSE_JOB=2, MEDIA_PURPOSE_VERIFICATION_DOCUMENT=3
Enum MediaState MEDIA_STATE_UNSPECIFIED=0, MEDIA_STATE_UPLOADED=1, MEDIA_STATE_SCANNING=2, MEDIA_STATE_AI_REVIEWED=3, MEDIA_STATE_HUMAN_REVIEW_PENDING=4, MEDIA_STATE_APPROVED=5, MEDIA_STATE_REJECTED=6, MEDIA_STATE_APPEAL_PENDING=7, MEDIA_STATE_APPEAL_RESOLVED=8
HTTP AccessRequestRecord {connectionId="string", createdAt="string", id="string", ownerUserId="string", purpose="string", requestedFields={items="string", type="array"}, requesterUserId="string", resolvedAt="string", status="string"}
HTTP AddressPermission {applicationId!={format="uuid", type="string"}, revision!={format="uuid", type="string"}, shared!="boolean"}
HTTP Application {createdAt={format="date-time", type="string"}, id={format="uuid", type="string"}, job="Card", status="string"}
HTTP ApplicationRecord {createdAt="string", id="string", jobId="string", message="string", providerUserId="string", status="string", updatedAt="string"}
HTTP ApplyJobRequest {message={maxLength=500, minLength=4, type="string"}}
HTTP AssignSafetyCase {responder!={maxLength=120, minLength=0, pattern="[^\\p{Cs}\\p{Cc}]+", type="string"}, revision!={minLength=1, pattern="(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", type="string"}}
HTTP AssignVerifierRequest {revision!={minLength=1, pattern="(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", type="string"}, verifier!={maxLength=120, minLength=0, pattern="[^\\p{Cs}\\p{Cc}]+", type="string"}}
HTTP AssignmentItem {assignedVerifier="string", createdAt="string", id="string", revision="string"}
HTTP AssignmentListRequest {cursor="string", limit={format="int32", maximum=100, minimum=1, type="integer"}}
HTTP AssignmentPage {items={items="AssignmentItem", type="array"}, limit={format="int32", type="integer"}, nextCursor="string"}
HTTP AuditTimelineEvent {actorUserId="string", createdAt="string", eventType="string", id="string", metadata={}, targetUserId="string"}
HTTP AuthSession {accessToken="string", expiresIn={format="int64", type="integer"}, publicUserId="string", refreshExpiresIn={format="int64", type="integer"}, refreshToken="string", roles={items="string", type="array"}, scope="string", tokenType="string", userId="string", userType="string", username="string"}
HTTP AuthenticatedUser {publicUserId="string", roles={items="string", type="array"}, tokenSubject="string", userId="string", userType="string"}
HTTP BadgeReceipt {verified="boolean"}
HTTP CanViewRequest {field!={minLength=1, pattern="phone|alternate_phone|email|full_address", type="string"}, ownerUserId!={maxLength=64, minLength=3, pattern="^[a-zA-Z0-9._-]+$", type="string"}}
HTTP CanViewResponse {allowed="boolean"}
HTTP CancelBookingRequest {applicationId={format="uuid", type="string"}, reason={maxLength=240, minLength=2, type="string"}}
HTTP Card {action="string", category="string", createdAt={format="date-time", type="string"}, id={format="uuid", type="string"}, locationLabel="string", reason="Reason", status="string", title="string", visibility="string"}
HTTP Confirmation {text="string"}
HTTP ConnectionListResponse {items={items="ConnectionRecord", type="array"}, limit={format="int32", type="integer"}, nextCursor="string"}
HTTP ConnectionRecord {decidedAt="string", id="string", invitationId="string", requestedAt="string", requestedByUserId="string", status="string", userAId="string", userBId="string"}
HTTP ConnectionRequest {targetUserId!={maxLength=64, minLength=3, pattern="^[a-zA-Z0-9._-]+$", type="string"}}
HTTP ConsentGrantRecord {expiresAt="string", grantedAt="string", grantedFields={}, granteeUserId="string", id="string", ownerUserId="string", revokedAt="string", status="string"}
HTTP ConsentPageAccessRequestRecord {items={items="AccessRequestRecord", type="array"}, limit={format="int32", type="integer"}, nextCursor="string"}
HTTP ConsentPageGrantRecord {items={items="GrantRecord", type="array"}, limit={format="int32", type="integer"}, nextCursor="string"}
HTTP CreateJobRequest {category!={maxLength=64, minLength=2, type="string"}, description!={maxLength=1000, minLength=10, type="string"}, locationLabel={maxLength=160, minLength=0, type="string"}, locationLatitude={format="double", maximum=90.0, minimum=-90.0, type="number"}, locationLongitude={format="double", maximum=180.0, minimum=-180.0, type="number"}, locationText!={maxLength=160, minLength=2, type="string"}, title!={maxLength=120, minLength=4, type="string"}, visibility!={minLength=1, pattern="public|connections_only", type="string"}}
HTTP DashboardMetrics {activeConsentGrants={format="int32", type="integer"}, consentRequests={format="int32", type="integer"}, pendingConnections={format="int32", type="integer"}, totalConnections={format="int32", type="integer"}, totalJobs={format="int32", type="integer"}, totalMedia={format="int32", type="integer"}}
HTTP DashboardResponse {metrics="DashboardMetrics", profile="ProfileRecord", recentJobs={items="RecentJobRecord", type="array"}}
HTTP DecideSafetyCase {decision!={minLength=1, pattern="escalate|resolved|referred|duplicate|insufficient_information", type="string"}, revision!={minLength=1, pattern="(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", type="string"}}
HTTP Discover {area="string", category="string", cursor="string", latitude={format="double", type="number"}, limit={format="int32", type="integer"}, longitude={format="double", type="number"}, q="string", radiusKm={format="double", type="number"}, sort="string"}
HTTP DiscoverPage {asOf={format="date-time", type="string"}, items={items="Card", type="array"}, limit={format="int32", type="integer"}, nextCursor="string", partial="boolean", recommendedAvailable="boolean", sort="string"}
HTTP GrantAccessRequest {expiresAt="string", grantedFields!={items={pattern="phone|alternate_phone|email|full_address", type="string"}, maxItems=4, minItems=1, type="array"}, purpose!={maxLength=200, minLength=3, pattern="[^\\p{Cs}\\x00]+", type="string"}}
HTTP GrantRecord {accessRequestId="string", connectionId="string", expiresAt="string", grantedAt="string", grantedFields={items="string", type="array"}, granteeUserId="string", id="string", ownerUserId="string", purpose="string", revokeReason="string", revokedAt="string", status="string"}
HTTP HealthResponse {dependencyStatus="string", service="string", status="string", timestamp="string"}
HTTP JobAddress {address="string", applicationId="string", canShare="boolean", id="string", revision="string", shared="boolean"}
HTTP JobRecord {acceptedApplicationId="string", assignedProviderUserId="string", assignmentRevokeUntil="string", bookingPaused="boolean", category="string", createdAt="string", description="string", id="string", locationLatitude={format="double", type="number"}, locationLongitude={format="double", type="number"}, locationText="string", seekerRating={format="double", type="number"}, seekerUserId="string", serverNow="string", status="string", title="string", updatedAt="string", visibility="string"}
HTTP LoginRequest {otp={pattern="[0-9]{6}", type="string"}, password!={maxLength=128, minLength=8, type="string"}, username!={maxLength=120, minLength=3, type="string"}}
HTTP LogoutResponse {success="boolean"}
HTTP Member {action="string", displayName="string", invitationId={format="uuid", type="string"}, locationLabel="string", serviceCategories={items="string", type="array"}, userId="string"}
HTTP MemberBlockRequest {targetUserId!={maxLength=64, minLength=3, pattern="^[a-zA-Z0-9._-]+$", type="string"}}
HTTP MemberBlockResponse {status="string"}
HTTP MemberRecord {createdAt="string", publicUserId="string", role="string", updatedAt="string", userId="string"}
HTTP NotificationListResponse {items={items="NotificationRecord", type="array"}, limit={format="int32", type="integer"}, nextCursor="string", unreadCount={format="int32", type="integer"}}
HTTP NotificationRecord {body="string", createdAt="string", data={additionalProperties={}, type="object"}, id="string", read="boolean", readAt="string", title="string", type="string", userId="string"}
HTTP OpenSafetyCase {revision!={minLength=1, pattern="(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", type="string"}}
HTTP Page {items={items="ApplicationRecord", type="array"}, limit={format="int32", type="integer"}, nextCursor="string", total={format="int64", type="integer"}}
HTTP PageApplication {items={items="Application", type="array"}, limit={format="int32", type="integer"}, nextCursor="string"}
HTTP PageCard {items={items="Card", type="array"}, limit={format="int32", type="integer"}, nextCursor="string"}
HTTP PageMember {asOf={format="date-time", type="string"}, items={items="Member", type="array"}, limit={format="int32", type="integer"}, nextCursor="string", partial="boolean"}
HTTP PagePosted {items={items="Posted", type="array"}, limit={format="int32", type="integer"}, nextCursor="string"}
HTTP PageRelationship {asOf={format="date-time", type="string"}, items={items="Relationship", type="array"}, limit={format="int32", type="integer"}, nextCursor="string", partial="boolean"}
HTTP Paging {cursor={maxLength=128, minLength=0, type="string"}, limit={format="int32", maximum=50, minimum=1, type="integer"}}
HTTP Posted {applicantCount={format="int64", type="integer"}, job="Card"}
HTTP ProfileContact {alternatePhone="string", email="string", emailMasked="string", fullAddress="string", phone="string", phoneMasked="string"}
HTTP ProfileRecord {area="string", city="string", contact="ProfileContact", displayName="string", editToken="string", firstName="string", lastName="string", ratingAverage={format="double", type="number"}, ratingCount={format="int32", type="integer"}, serviceCategories={items="string", type="array"}, userId="string", verified="boolean", visibility={additionalProperties="boolean", type="object"}}
HTTP Reason {area="string", match="string", radiusKm={format="double", type="number"}}
HTTP ReasonRequest {reason={maxLength=240, minLength=2, type="string"}}
HTTP Receipt {accepted="boolean"}
HTTP RecentJobRecord {category="string", createdAt="string", id="string", locationText="string", status="string", title="string"}
HTTP RefreshRequest {refreshToken!={minLength=1, type="string"}, staff="boolean"}
HTTP RegisterRequest {acceptanceSource!={minLength=1, type="string"}, acceptedLegalAt!={minLength=1, type="string"}, acceptedPrivacyPolicyVersion!={minLength=1, type="string"}, acceptedTermsVersion!={minLength=1, type="string"}, email!={format="email", maxLength=120, minLength=0, type="string"}, firstName!={maxLength=80, minLength=2, type="string"}, lastName={maxLength=80, minLength=0, type="string"}, password!={maxLength=128, minLength=8, pattern="^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d).+$", type="string"}, phone={maxLength=20, minLength=8, pattern="^[+0-9][0-9\\s-]{7,19}$", type="string"}, userType="string", username!={maxLength=64, minLength=3, pattern="^[a-zA-Z0-9._-]+$", type="string"}}
HTTP Relationship {decidedAt="string", displayName="string", id="string", invitationId="string", locationLabel="string", requestedAt="string", requestedByUserId="string", serviceCategories={items="string", type="array"}, status="string", userAId="string", userBId="string"}
HTTP Request {acceptedPrivacyPolicyVersion!={minLength=1, type="string"}, acceptedTermsVersion!={minLength=1, type="string"}, firstName!={maxLength=80, minLength=2, type="string"}, lastName={maxLength=80, minLength=0, type="string"}, username!={maxLength=64, minLength=3, pattern="^[a-zA-Z0-9._-]+$", type="string"}}
HTTP RequestAccessRequest {connectionId!={minLength=1, pattern="(?i)^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$", type="string"}, ownerUserId!={maxLength=64, minLength=3, pattern="^[a-zA-Z0-9._-]+$", type="string"}, purpose!={maxLength=200, minLength=3, pattern="[^\\p{Cs}\\x00]+", type="string"}, requestedFields!={items={pattern="phone|alternate_phone|email|full_address", type="string"}, maxItems=4, minItems=1, type="array"}}
HTTP ReviewAccess {assignment="boolean", badge="boolean", moderation="boolean", safety="boolean", safetyLead="boolean", verification="boolean"}
HTTP ReviewedVideo {mediaId!={minLength=1, pattern="[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}", type="string"}, reviewedSha256!={minLength=1, pattern="[a-f0-9]{64}", type="string"}}
HTTP RevokeAccessRequest {reason!={maxLength=300, minLength=3, type="string"}}
HTTP RevokeAssignmentRequest {applicationId!={format="uuid", type="string"}, reason={maxLength=240, minLength=2, type="string"}}
HTTP SafetyCaseDetails {details="string", subjectId="string"}
HTTP SafetyCaseItem {assignee="string", createdAt="string", id="string", reason="string", revision="string", status="string", subjectType="string"}
HTTP SafetyCasePage {items={items="SafetyCaseItem", type="array"}, limit={format="int32", type="integer"}, nextCursor="string"}
HTTP SafetyQueueRequest {cursor="string", limit={format="int32", maximum=100, minimum=1, type="integer"}, queue!={minLength=1, pattern="assignment|mine", type="string"}}
HTTP SafetyReceipt {createdAt="string", id="string", status="string"}
HTTP SafetyReceiptPage {items={items="SafetyReceipt", type="array"}, nextCursor="string"}
HTTP SafetyReport {details={maxLength=500, minLength=0, type="string"}, reason!={minLength=1, pattern="harassment|fraud|privacy|threat|other", type="string"}, subjectId!={maxLength=64, minLength=0, type="string"}, subjectType!={minLength=1, pattern="member|job|media|interaction", type="string"}}
HTTP Search {area={maxLength=120, minLength=0, type="string"}, cursor={maxLength=128, minLength=0, type="string"}, limit={format="int32", maximum=20, minimum=1, type="integer"}, q={maxLength=120, minLength=0, type="string"}, widerArea={maxLength=120, minLength=0, type="string"}}
HTTP SearchJobsRequest {category="string", latitude={format="double", type="number"}, limit={format="int32", type="integer"}, locationText="string", longitude={format="double", type="number"}, minSeekerRating={format="double", type="number"}, q="string", radiusKm={format="double", type="number"}, statuses="string", visibility="string"}
HTTP SharingPage {editToken="string", items={items="SharingRecipient", type="array"}, nextCursor="string", sharingToken="string"}
HTTP SharingRecipient {fields={items="string", type="array"}, userId="string"}
HTTP Status {complete="boolean", privacyPolicyVersion="string", termsVersion="string"}
HTTP SubmitVerificationRequest {documentMediaIds!={items={minLength=1, pattern="(?i)^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$", type="string"}, maxItems=5, minItems=1, type="array"}, documentType!={maxLength=50, minLength=0, type="string"}, notes={maxLength=500, minLength=0, type="string"}}
HTTP TimelineAccessRequest {createdAt="string", id="string", ownerUserId="string", requestedFields={}, requesterUserId="string", resolvedAt="string", status="string"}
HTTP TimelineRequest {cursor="string", limit={format="int32", maximum=200, minimum=1, type="integer"}, memberId!={minLength=1, type="string"}, section={pattern="accessRequests|consentGrants|auditEvents", type="string"}}
HTTP TimelineResponse {accessRequests={items="TimelineAccessRequest", type="array"}, auditEvents={items="AuditTimelineEvent", type="array"}, consentGrants={items="ConsentGrantRecord", type="array"}, limit={format="int32", type="integer"}, member="MemberRecord", nextAccessRequestsCursor="string", nextAuditEventsCursor="string", nextConsentGrantsCursor="string"}
HTTP UnreadCountResponse {unreadCount={format="int32", type="integer"}}
HTTP UpdateProfileRequest {alternatePhone={maxLength=20, minLength=8, pattern="^[+0-9][0-9\\s-]{7,19}$", type="string"}, area={maxLength=80, minLength=0, type="string"}, city={maxLength=80, minLength=0, type="string"}, clearFields={items={minLength=1, type="string"}, maxItems=7, minItems=0, type="array"}, editToken!={maxLength=36, minLength=0, type="string"}, email={format="email", maxLength=120, minLength=0, type="string"}, firstName={maxLength=80, minLength=2, type="string"}, fullAddress={maxLength=240, minLength=5, type="string"}, lastName={maxLength=80, minLength=0, type="string"}, phone={maxLength=20, minLength=8, pattern="^[+0-9][0-9\\s-]{7,19}$", type="string"}, serviceCategories={items="string", maxItems=20, minItems=0, type="array"}, sharingToken={maxLength=128, minLength=0, type="string"}}
HTTP UpdatedCountResponse {updated={format="int32", type="integer"}}
HTTP VerificationListRequest {cursor="string", limit={format="int32", maximum=100, minimum=1, type="integer"}, newestFirst="boolean", query={maxLength=100, minLength=0, type="string"}, status={pattern="pending|under_review|approved|rejected", type="string"}}
HTTP VerificationNotice {code="string"}
HTTP VerificationPage {items={items="VerificationRecord", type="array"}, limit={format="int32", type="integer"}, nextCursor="string", total={format="int64", type="integer"}}
HTTP VerificationRecord {assignmentId="string", bookingEligible="boolean", createdAt="string", documentMediaIds={items="string", type="array"}, documentType="string", id="string", notes="string", reviewedAt="string", reviewerNotes="string", reviewerUserId="string", status="string", updatedAt="string", userId="string"}
HTTP VerificationReviewRequest {assignmentId!={minLength=1, pattern="(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", type="string"}, decision!={minLength=1, pattern="approved|rejected", type="string"}, notes={maxLength=1000, minLength=0, pattern="[^\\p{Cs}\\x00]*", type="string"}, reviewedVideos={items="ReviewedVideo", maxItems=5, minItems=0, type="array"}}
HTTP VerifyMemberRequest {verified!="boolean"}
Message CompleteUploadRequest 1 media_id:STRING, 2 etag:STRING
Message CreateUploadTicketRequest 1 kind:MediaKind, 2 content_type:STRING, 3 file_size_bytes:INT64, 4 checksum_sha256:STRING, 5 original_file_name:STRING, 6 purpose:MediaPurpose, 7 job_id:STRING
Message DownloadableMedia 1 id:STRING, 2 owner_user_id:STRING, 3 profile_user_id:STRING, 4 job_id:STRING, 5 kind:MediaKind, 6 purpose:MediaPurpose, 7 content_type:STRING, 8 file_size_bytes:INT64, 9 state:MediaState, 10 created_at:STRING, 11 updated_at:STRING, 12 download_url:STRING, 13 download_url_expires_at:STRING
Message DownloadableMediaPage 1 items:DownloadableMedia[], 2 limit:INT32, 3 next_cursor:STRING
Message GetModerationDetailsRequest 1 media_id:STRING, 2 verification_request_id:STRING
Message ListJobMediaRequest 1 job_id:STRING, 2 limit:INT32, 3 cursor:STRING
Message ListModerationQueueRequest 1 stage:STRING, 2 status:STRING, 3 limit:INT32, 4 query:STRING, 5 newest_first:BOOL, 6 cursor:STRING, 7 purpose:STRING
Message ListMyMediaRequest 1 limit:INT32, 2 cursor:STRING
Message ListProfileMediaRequest 1 profile_user_id:STRING, 2 limit:INT32, 3 cursor:STRING
Message ListVerificationDocumentsRequest 1 limit:INT32, 2 cursor:STRING
Message MediaAsset 1 id:STRING, 2 owner_user_id:STRING, 3 profile_user_id:STRING, 4 job_id:STRING, 5 kind:MediaKind, 6 purpose:MediaPurpose, 7 bucket_name:STRING, 8 object_key:STRING, 9 content_type:STRING, 10 file_size_bytes:INT64, 11 checksum_sha256:STRING, 12 state:MediaState, 13 created_at:STRING, 14 updated_at:STRING, 15 rejection_reason_code:STRING, 16 rejection_message:STRING, 17 appeal_eligible:BOOL
Message MediaPage 1 items:MediaAsset[], 2 limit:INT32, 3 next_cursor:STRING
Message ModerationDetails 1 media:ModerationMedia?, 2 moderation_jobs:ModerationJob[]
Message ModerationJob 1 id:STRING, 2 media_asset_id:STRING, 3 stage:STRING, 4 status:STRING, 5 assigned_moderator_user_id:STRING, 6 reason_code:STRING, 7 details_json:STRING, 8 created_at:STRING, 9 completed_at:STRING
Message ModerationMedia 1 id:STRING, 2 owner_user_id:STRING, 3 profile_user_id:STRING, 4 job_id:STRING, 5 kind:MediaKind, 6 purpose:MediaPurpose, 7 bucket_name:STRING, 8 object_key:STRING, 9 content_type:STRING, 10 file_size_bytes:INT64, 11 checksum_sha256:STRING, 12 state:MediaState, 13 moderation_reason_codes:STRING[], 14 ai_scores_json:STRING, 15 created_at:STRING, 16 updated_at:STRING, 17 preview_url:STRING, 18 preview_url_expires_at:STRING
Message ModerationQueueItem 1 moderation_job_id:STRING, 2 media_id:STRING, 3 stage:STRING, 4 status:STRING, 5 reason_code:STRING, 6 moderation_created_at:STRING, 7 media_state:MediaState, 8 owner_user_id:STRING, 9 kind:MediaKind, 10 purpose:MediaPurpose, 11 content_type:STRING, 12 file_size_bytes:INT64, 13 owner_display_name:STRING
Message ModerationQueuePage 1 items:ModerationQueueItem[], 2 limit:INT32, 3 next_cursor:STRING, 4 total:INT64
Message ProcessModerationJobsRequest 1 limit:INT32
Message ProcessModerationJobsResponse 1 selected:INT32, 2 processed:INT32, 3 technical_approved:INT32, 4 technical_rejected:INT32, 5 ai_completed:INT32, 6 errors:INT32
Message RequestMediaReviewRequest 1 media_id:STRING
Message ReviewMediaRequest 1 media_id:STRING, 2 decision:STRING, 3 reason_code:STRING, 4 notes:STRING, 5 reviewed_sha256:STRING, 6 playback_confirmed:BOOL
Message UploadTicket 1 upload_url:STRING, 2 expires_at:STRING, 3 required_headers:RequiredHeadersEntry[], 4 media_id:STRING, 5 bucket_name:STRING, 6 object_key:STRING
RPC media.AdminMediaService.GetModerationDetails GetModerationDetailsRequest -> ModerationDetails
RPC media.AdminMediaService.ListModerationQueue ListModerationQueueRequest -> ModerationQueuePage
RPC media.AdminMediaService.ProcessModerationJobs ProcessModerationJobsRequest -> ProcessModerationJobsResponse
RPC media.AdminMediaService.ReviewMedia ReviewMediaRequest -> MediaAsset
RPC media.MediaService.CompleteUpload CompleteUploadRequest -> MediaAsset
RPC media.MediaService.CreateUploadTicket CreateUploadTicketRequest -> UploadTicket
RPC media.MediaService.ListJobMedia ListJobMediaRequest -> DownloadableMediaPage
RPC media.MediaService.ListMyMedia ListMyMediaRequest -> MediaPage
RPC media.MediaService.ListProfileMedia ListProfileMediaRequest -> DownloadableMediaPage
RPC media.MediaService.ListVerificationDocuments ListVerificationDocumentsRequest -> MediaPage
RPC media.MediaService.RequestMediaReview RequestMediaReviewRequest -> MediaAsset
Route GET /api/admin/media/moderation-queue {response.200={}}
Route GET /api/admin/media/{mediaId}/moderation {path.mediaId!="string", response.200={}}
Route GET /api/admin/oversight/assignments {query.request!="AssignmentListRequest", response.200={*/*="AssignmentPage"}}
Route GET /api/admin/oversight/review-access {response.200={*/*="ReviewAccess"}}
Route GET /api/admin/oversight/safety {query.request!="SafetyQueueRequest", response.200={*/*="SafetyCasePage"}}
Route GET /api/admin/oversight/timeline {query.request!="TimelineRequest", response.200={*/*="TimelineResponse"}}
Route GET /api/admin/oversight/verifications {query.request!="VerificationListRequest", response.200={*/*="VerificationPage"}}
Route GET /api/auth/me {response.200={*/*="AuthenticatedUser"}}
Route GET /api/auth/member-onboarding {response.200={*/*="Status"}}
Route GET /api/connections {query.cursor="string", query.limit={format="int32", type="integer"}, response.200={*/*="ConnectionListResponse"}}
Route GET /api/consent/grants {query.cursor="string", query.limit={format="int32", type="integer"}, response.200={*/*="ConsentPageGrantRecord"}}
Route GET /api/consent/requests {query.cursor="string", query.limit={format="int32", type="integer"}, response.200={*/*="ConsentPageAccessRequestRecord"}}
Route GET /api/health {response.200={*/*="HealthResponse"}}
Route GET /api/health/live {response.200={*/*="HealthResponse"}}
Route GET /api/health/startup {response.200={*/*="HealthResponse"}}
Route GET /api/jobs/discover {query.input!="Discover", response.200={*/*="DiscoverPage"}}
Route GET /api/jobs/mine/applications {query.page!="Paging", response.200={*/*="PageApplication"}}
Route GET /api/jobs/mine/assigned {query.page!="Paging", response.200={*/*="PageCard"}}
Route GET /api/jobs/mine/posted {query.page!="Paging", response.200={*/*="PagePosted"}}
Route GET /api/jobs/search {query.request!="SearchJobsRequest", response.200={*/*={items="JobRecord", type="array"}}}
Route GET /api/jobs/{id} {path.id!="string", response.200={*/*="JobRecord"}}
Route GET /api/jobs/{id}/address {path.id!="string", response.200={*/*="JobAddress"}}
Route GET /api/jobs/{id}/applications {path.id!="string", query.page!="Paging", query.shortlistedOnly={default=false, type="boolean"}, response.200={*/*="Page"}}
Route GET /api/media {response.200={}}
Route GET /api/media/public/{ownerUserId} {path.ownerUserId!="string", response.200={}}
Route GET /api/notifications {query.cursor="string", query.limit={format="int32", type="integer"}, query.unreadOnly={default=false, type="boolean"}, response.200={*/*="NotificationListResponse"}}
Route GET /api/notifications/unread-count {response.200={*/*="UnreadCountResponse"}}
Route GET /api/people/{mode} {path.mode!="string", query.input!="Search", response.200={*/*="PageMember"}}
Route GET /api/people/{section} {path.section!="string", query.input!="Paging", response.200={*/*="PageRelationship"}}
Route GET /api/profiles/me {response.200={*/*="ProfileRecord"}}
Route GET /api/profiles/me/dashboard {response.200={*/*="DashboardResponse"}}
Route GET /api/profiles/me/sharing-impact {query.cursor="string", query.fields!="string", response.200={*/*="SharingPage"}}
Route GET /api/profiles/me/verification {response.200={*/*="object"}}
Route GET /api/profiles/{userId} {path.userId!="string", response.200={*/*="ProfileRecord"}}
Route GET /api/safety/reports {header.X-Report-Cursor="string", response.200={*/*="SafetyReceiptPage"}}
Route GET /api/safety/reports/{id} {path.id!="string", response.200={*/*="SafetyReceipt"}}
Route PATCH /api/admin/oversight/members/{userId}/verify {body!={application/json="VerifyMemberRequest"}, header.Idempotency-Key!="string", path.userId!="string", response.200={*/*="BadgeReceipt"}}
Route PATCH /api/notifications/read-all {response.200={*/*="UpdatedCountResponse"}}
Route PATCH /api/notifications/{id}/read {path.id!="string", response.200={*/*="NotificationRecord"}}
Route PATCH /api/profiles/me {body!={application/json="UpdateProfileRequest"}, response.200={*/*="ProfileRecord"}}
Route POST /api/admin/media/moderation/process {response.200={}}
Route POST /api/admin/media/{mediaId}/review {path.mediaId!="string", response.200={}}
Route POST /api/admin/oversight/assignments/{id} {body!={application/json="AssignVerifierRequest"}, path.id!={pattern="(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", type="string"}, response.200={*/*="AssignmentItem"}}
Route POST /api/admin/oversight/safety/{id}/assign {body!={application/json="AssignSafetyCase"}, path.id!={pattern="(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", type="string"}, response.204={}}
Route POST /api/admin/oversight/safety/{id}/decide {body!={application/json="DecideSafetyCase"}, path.id!={pattern="(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", type="string"}, response.204={}}
Route POST /api/admin/oversight/safety/{id}/open {body!={application/json="OpenSafetyCase"}, path.id!={pattern="(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", type="string"}, response.200={*/*="SafetyCaseDetails"}}
Route POST /api/admin/oversight/verifications/{id}/review {body!={application/json="VerificationReviewRequest"}, path.id!={pattern="(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", type="string"}, response.201={*/*="VerificationRecord"}}
Route POST /api/auth/account-deletion {body!={application/json="Confirmation"}, response.202={*/*="Receipt"}}
Route POST /api/auth/login {body!={application/json="LoginRequest"}, response.201={*/*="AuthSession"}}
Route POST /api/auth/logout {body!={application/json="RefreshRequest"}, response.201={*/*="LogoutResponse"}}
Route POST /api/auth/member-email-verification {response.202={*/*="VerificationNotice"}}
Route POST /api/auth/member-onboarding {body!={application/json="Request"}, response.200={*/*="Status"}}
Route POST /api/auth/refresh {body!={application/json="RefreshRequest"}, response.201={*/*="AuthSession"}}
Route POST /api/auth/register {body!={application/json="RegisterRequest"}, response.202={*/*="VerificationNotice"}}
Route POST /api/connections/request {body!={application/json="ConnectionRequest"}, header.Idempotency-Key!="string", response.201={*/*="ConnectionRecord"}}
Route POST /api/connections/{id}/accept {header.Idempotency-Key!="string", path.id!="string", response.201={*/*="ConnectionRecord"}}
Route POST /api/connections/{id}/block {header.Idempotency-Key!="string", path.id!="string", response.201={*/*="ConnectionRecord"}}
Route POST /api/connections/{id}/decline {header.Idempotency-Key!="string", path.id!="string", response.201={*/*="ConnectionRecord"}}
Route POST /api/consent/can-view {body!={application/json="CanViewRequest"}, response.201={*/*="CanViewResponse"}}
Route POST /api/consent/request-access {body!={application/json="RequestAccessRequest"}, header.Idempotency-Key!="string", response.201={*/*="AccessRequestRecord"}}
Route POST /api/consent/{grantId}/revoke {body!={application/json="RevokeAccessRequest"}, header.Idempotency-Key!="string", path.grantId!="string", response.201={*/*="GrantRecord"}}
Route POST /api/consent/{requestId}/decline {header.Idempotency-Key!="string", path.requestId!="string", response.200={*/*="AccessRequestRecord"}}
Route POST /api/consent/{requestId}/grant {body!={application/json="GrantAccessRequest"}, header.Idempotency-Key!="string", path.requestId!="string", response.201={*/*="GrantRecord"}}
Route POST /api/consent/{requestId}/withdraw {header.Idempotency-Key!="string", path.requestId!="string", response.200={*/*="AccessRequestRecord"}}
Route POST /api/jobs {body!={application/json="CreateJobRequest"}, header.Idempotency-Key!="string", response.201={*/*="JobRecord"}}
Route POST /api/jobs/applications/{applicationId}/accept {header.Idempotency-Key!="string", path.applicationId!="string", response.201={*/*="ApplicationRecord"}}
Route POST /api/jobs/applications/{applicationId}/reject {body={application/json="ReasonRequest"}, header.Idempotency-Key!="string", path.applicationId!="string", response.201={*/*="ApplicationRecord"}}
Route POST /api/jobs/applications/{applicationId}/shortlist {header.Idempotency-Key!="string", path.applicationId!={format="uuid", type="string"}, response.201={*/*="ApplicationRecord"}}
Route POST /api/jobs/applications/{applicationId}/unshortlist {header.Idempotency-Key!="string", path.applicationId!={format="uuid", type="string"}, response.201={*/*="ApplicationRecord"}}
Route POST /api/jobs/applications/{applicationId}/withdraw {header.Idempotency-Key!="string", path.applicationId!="string", response.201={*/*="ApplicationRecord"}}
Route POST /api/jobs/{id}/address {body!={application/json="AddressPermission"}, header.Idempotency-Key!="string", path.id!="string", response.200={*/*="JobAddress"}}
Route POST /api/jobs/{id}/apply {body={application/json="ApplyJobRequest"}, header.Idempotency-Key!="string", path.id!="string", response.201={*/*="ApplicationRecord"}}
Route POST /api/jobs/{id}/booking/cancel {body={application/json="CancelBookingRequest"}, header.Idempotency-Key!="string", path.id!="string", response.201={*/*="JobRecord"}}
Route POST /api/jobs/{id}/booking/close {header.Idempotency-Key!="string", path.id!="string", response.201={*/*="JobRecord"}}
Route POST /api/jobs/{id}/booking/complete {header.Idempotency-Key!="string", path.id!="string", response.201={*/*="JobRecord"}}
Route POST /api/jobs/{id}/booking/payment-done {body={application/json="string"}, header.Idempotency-Key!="string", path.id!="string", query.params!={additionalProperties="string", type="object"}, response.201={*/*="JobRecord"}}
Route POST /api/jobs/{id}/booking/payment-received {body={application/json="string"}, header.Idempotency-Key!="string", path.id!="string", query.params!={additionalProperties="string", type="object"}, response.201={*/*="JobRecord"}}
Route POST /api/jobs/{id}/booking/revoke-assignment {body!={application/json="RevokeAssignmentRequest"}, header.Idempotency-Key!="string", path.id!="string", response.201={*/*="JobRecord"}}
Route POST /api/jobs/{id}/booking/start {header.Idempotency-Key!="string", path.id!="string", response.201={*/*="JobRecord"}}
Route POST /api/media/upload-ticket {response.200={}}
Route POST /api/media/{mediaId}/complete {path.mediaId!="string", response.200={}}
Route POST /api/people/block {body!={application/json="MemberBlockRequest"}, header.Idempotency-Key!="string", response.200={*/*="MemberBlockResponse"}}
Route POST /api/profiles/me/verification {body!={application/json="SubmitVerificationRequest"}, response.201={*/*="VerificationRecord"}}
Route POST /api/safety/reports {body!={application/json="SafetyReport"}, header.Idempotency-Key!="string", response.201={*/*="SafetyReceipt"}}
```
