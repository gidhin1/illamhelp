# Project Rules

## Pre-production contract

Until the project owner announces launch, keep one current contract across the API, web, admin, Android and iPhone. Update affected clients, tests, fixtures and docs together. Use unnumbered first-party routes, RPCs, events and UI labels. Edit the fresh-install schema directly and test it through existing provisioning on an isolated database. Existing databases require separate authorization for deletion. [Repository instructions](../AGENTS.md)

These rules define the required outcome. See the [business requirements](../BUSINESS_REQUIREMENTS.md) for implementation status and the [release register](brd/acceptance.md#release-register) for unresolved controls.

## 1) Product Rules

- Applying does not require a badge. Assignment and Start each require a current badge and staff-approved Government ID with cleared evidence. If staff withdraw approval, pause progress until fresh staff review. Keep reporting and eligible cancellation available. See [APP-008](brd/marketplace.md#applications-and-assignments).
- If member reviews are enabled, only the poster of a completed booking may review its assigned worker. [Review requirements](brd/marketplace.md#reviews-and-reputation)
- Every booking state change must create an immutable audit event.
- Admin moderation actions must include actor ID, reason, and timestamp.
- Platform content must be reviewed by admin before publishing.
- Image/video uploads are allowed only for service-relevant professional content.
- Member playback requires approval and permission to see the parent job or profile.
- PII/contact information must stay masked by default between users.
- Mutual acquaintance approval is mandatory before PII consent requests.
- Only data owner can grant or revoke access to their PII/contact details.

## 2) Security Rules (Mandatory)

- Enforce least privilege for all services and users.
- Use OIDC/OAuth2 through Keycloak; do not build custom auth.
- MFA is mandatory for admin/support roles.
- Encrypt data in transit (`TLS 1.3`) and at rest.
- Store secrets outside code; use encrypted secret workflows (`SOPS + age`).
- Run SAST, secret scanning, dependency scanning, and container scanning on every PR.
- Block merges on critical/high vulnerabilities unless formal exception is approved.
- Keep full audit logs for auth, payments, profile verification, moderation, and role changes.
- Enforce malware scan and metadata sanitization on all uploaded media files.
- Deny direct public object storage access; allow only signed URL delivery.
- Encrypt sensitive PII fields at rest with managed key rotation.
- Enforce consent checks server-side; client-side checks alone are invalid.

## 3) Engineering Rules

- Use Java and Maven for the Spring Boot API and strict TypeScript for web, admin, shared packages and mobile.
- All external integrations use adapter interfaces (no vendor lock in core domain).
- New modules require:
  - Unit tests
  - Integration tests for persistence and auth
  - API contract tests (for public endpoints)
- Definition of Done requires:
  - Code review approved
  - CI green
  - Security gates passed
  - Docs updated

## 4) Data and Privacy Rules

- Collect only minimum required PII.
- Sensitive documents must use private object storage access only (signed URLs).
- Retention policy must be defined per data class (profile docs, chats, logs, payments).
- Users must be able to request account deletion/anonymization according to legal policy.
- Strip geolocation and unnecessary EXIF metadata from all public media outputs.
- PII data classes:
  - `public`: safe profile fields
  - `masked`: partially hidden identity/contact fields
  - `consent_required`: full phone/email/address and similar sensitive fields
  - `never_share`: KYC/government documents, internal risk notes
- `never_share` data is never visible to other end users under any condition.
- Consent grants must be field-scoped, owner-scoped, and time-bounded where required.
- Revocation must remove access immediately across APIs, caches, and generated responses.

## 5) Reliability Rules

- Error budgets tied to SLOs for API and search.
- All critical jobs must be idempotent and retry-safe.
- Backups must be automated and restore-tested on schedule.
- Incident severity model (`SEV-1` to `SEV-4`) and response playbooks are required.

## 6) Branching and Release Rules

- `main` is always deployable.
- Short-lived feature branches and pull requests only.
- Protected branches require:
  - Passing checks
  - At least one reviewer approval
  - No unresolved security alerts
- After launch, use semantic versioning and release notes for production deployments. Keep pre-production application contracts unnumbered.

## 7) Compliance and Trust Rules

- Track consent and policy acceptance events.
- Keep moderation evidence and dispute logs for defined retention windows.
- Periodically review abuse/fraud rules and update detection thresholds.
- Restrict privileged admin actions with explicit RBAC scopes.

## 8) Media Moderation Rules (Mandatory)

- Store incoming files privately in quarantine. Verification documents follow their own private review workflow.
- Record which checks ran and their detector revisions. Incomplete coverage and scanner outages require review.
- Technical checks may reject a file. Staff approval is required to release job or profile media to its intended audience.
- Rejected media remains private and includes standardized rejection reason codes.
- Public endpoints must filter out all non-approved media states.
- Authorize issuance of short-lived playback links. An existing link can serve reads until its 60-second expiry.
- All moderation actions must be auditable and immutable.

## 9) PII Sharing Rules (Mandatory)

- PII/contact sharing requires two-step approval:
  - Step 1: mutual acquaintance approval between both users
  - Step 2: explicit owner consent for requested data types
- Access to shared PII must be least-privilege and minimal by default.
- All PII access must be tied to business context (active booking, dispute, or approved connection).
- Owner can revoke consent at any time without counterparty approval.
- Every grant, view, and revoke action must include actor ID, target ID, purpose, and timestamp.
