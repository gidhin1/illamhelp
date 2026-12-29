# Local verification record

## Photo previews and moderation dashboard recovery

**29 December 2026** · [Media](../brd/trust-operations.md) · [Dashboard](../brd/screens.md) · [Test setup](automation.md#photo-enlargement-and-staff-dashboard)

| Check | Local observation |
|---|---|
| TC-MED-014-A and TC-UXQ-006-A | A regression test found two opening actions for a single photo. Pressing the image or caption now opens the same viewer. Reporting and video playback remain separate. The caption’s calculated contrast against its opaque surface is 17.72 to 1 in light mode and 13.97 to 1 in dark mode. |
| Paired native preview | Inspected the shared gallery in the Android emulator and iPhone simulator with two fixture photos. The original dark caption was hard to read. The revised English and right-to-left sample captions wrapped below the frame at default and doubled preview text sizes in both themes. The test scaled preview text locally and left system settings unchanged. |
| TC-SCR-041-A and TC-ADM-003-A | A local staff account with MFA passed four Chromium tests at 390 and 1,366 CSS pixels in both themes. The dashboard showed the five oldest of 106 pending uploads, one approved and one rejected. Checked the filter, keyboard reset, 719 and 720 px layout boundary, navigation, offline return and retry. All four runs passed again with a number overflow check that includes 320 px. Component tests confirmed the eight-second deadline, cancellation on loss of duty and recovery after renewal. Three regressions reproduced stale populated, empty and failed states before the fix. |
| Dashboard layout | The isolated browser component check caught clipped number text. After the spacing fix, Chromium and WebKit passed 120 combinations across 320 and 1,366 px, both themes, English, expanded and right-to-left samples, loading, empty, populated, failure and restricted staff. Main content kept one queue action for moderators and none for other staff. Navigation was measured separately. |
| TC-LNG-004-C | The committed client build passed 100 Chromium and WebKit layout cases plus six staff navigation runs across English, expanded and right-to-left samples. The staff runs covered both themes and widths of 320, 768 and 1,440 px. Login and recovery checks passed in two disposable realms. The staff MFA suite confirmed replay denial after application and issuer role removal. |
| Workspace | Lint, type checks, both web builds and 1,316 client tests passed. The client total includes 224 admin, 487 member web, 411 native and 194 shared tests. All 267 QA, five moderation and four capacity checks passed. The catalogue mapped 454 requirements to 713 cases and 26 controls. |

The paired preview covers development clients. Physical devices, system text scaling, spoken VoiceOver and TalkBack journeys on each affected screen, and independent translation review remain open.

## Job results, invitations and profile galleries

**29 December 2026** · [Search](../brd/marketplace.md#discover-and-general-search) · [People](../brd/marketplace.md#people-worker-discovery-and-invitations) · [Test setup](automation.md#job-results-invitations-and-profile-galleries)

| Check | Local observation |
|---|---|
| TC-DSC-011-A and TC-DSC-012-A | The full API package run passed 673 tests with no skips on disposable services. With PostgreSQL and a live local public index, the six search cases kept eligible results when the first indexed job was blocked, rejected, withdrawn or cancelled, an exact category filter missed a substring, or the index lagged. A targeted rerun also confirmed which job the keyword index returned first. |
| TC-DSC-005-A and TC-DSC-006-A | With 149, 150 and 151 eligible recent jobs, Recommended returned 149, 150 and 150 distinct jobs across pages without a retry warning. Access lost during refill still produced a partial result or an unavailable response when no cards remained. |
| TC-NFR-007-A | After a hosted fixture timeout, the local HTTP test seeded in batches of at most 100. All 48 traced pages retained their read counts across the original 100 and 1,000 row cohorts. No query or timeout allowance changed. |
| TC-PPL-006-A, TC-PPL-007-A and TC-SCR-030-A | Four Chromium runs passed without retries at 390 and 1,366 pixels in both themes. Two newly registered members saw outgoing and incoming states. After acceptance in People, a gallery retry on the existing page changed a restriction into a confirmed empty result. Reopening the profile returned Connected. The self gallery and member preview were checked separately. |
| Clients | Lint, type checks, both web builds and 1,305 tests passed across 216 admin, 487 member web, 408 mobile and 194 shared package tests. Invitation tests covered the canonical member ID, same-key recovery for unexpected status or mismatched receipts, and closed requests. Gallery tests covered access removal, page retries, duplicate items and late replies. Both web badge states passed. |
| TC-SCR-056-A and TC-VER-008-B | Both installed development clients displayed incoming, outgoing and connected profile states in both themes with matching badge visibility. The Android emulator reproduced a key creation failure with the deferred module load. Both platforms generated a key with the direct import. A private fixture exercised the real command handler with synthetic responses. The 24 header and button views did not exercise a real account, persistent storage, a device restart or physical hardware. |
| Paired local devices | The installed Android emulator and iPhone simulator clients used the real mobile registration and login functions against fresh local services. Chromium verified both disposable emails. In light mode, Android sent the request and iPhone saw the incoming invitation. Both displayed the connection requirement. After the iPhone client accepted, both showed Connected and the same single relationship in dark mode. The fixture drove the real profile handler and called the acceptance API directly. This did not verify navigation, manual taps, persistence, physical devices or signed releases. |
| Traceability | 267 QA, five moderation and four capacity tests passed. The catalogue links 454 requirements, 713 test designs and 26 controls. The English inventory covers 75 screens and 197 sources. Translation review remains open. |

Independent source review covered search membership, loss of access, invitation receipts, telemetry and retry keys. Launch still requires independently graded relevance data, representative performance measurements and release checks on physical devices.

## Confidential safety reports

**29 December 2026** · [Safety and support](../brd/trust-operations.md#safety-reports-and-human-support) · [Test setup](automation.md#confidential-safety-reports)

| Check | Local observation |
|---|---|
| TC-INT-003-H76 and TC-INT-006-H77–H79 | The packaged API passed 656 tests on fresh services with no skips. The 23 staff safety cases covered separate grants, assignment, reopening after handoff, escalation, closure, stale and competing decisions, actor-bound paging and conflicts after a booking or invitation changed. |
| TC-INT-006-H69 and SUP-002 | The API returned the reporter’s own references, submission times and stages. Replayed submissions returned current progress. A different account could not read the report. |
| Clients | Lint, type checks, both web builds and 1,217 tests passed across 216 staff, 460 member web, 354 mobile and 187 shared package tests. A web retry after a timeout and then a receipt with a private reporter field kept the same command key until a valid response arrived. |
| TC-SCR-075-A and TC-HLP-004-A | Four Chromium journeys passed without retries on fresh local services. Each exercised member registration and reporting, two separate staff logins with MFA, assignment, deliberate opening, confirmation and the member history. Both staff and member pages ran at 1366 and 390 pixels in both themes. The light cases closed and the dark cases escalated. Temporary account cleanup succeeded. |
| Android and iPhone | In the installed debug clients, a private fixture opened My reports with four synthetic receipts. Both themes showed each complete reference and stage without clipping. This isolated rendering check bypassed navigation and persistence. Live submission, account switching and restart recovery still need device checks. The Android preview used a light system bar even in dark mode. Check the full app shell separately. |
| Paired launcher | With both simulators running, the loopback Metro listener answered its status probe. The client sockets stayed connected after restart with one socket in TIME_WAIT at the last sample before stopping the preview. The earlier run had exhausted local ports. The 13 launcher checks passed. This short observation does not establish long-session stability. |
| Traceability | 265 QA, five moderation and four capacity tests passed. The catalogue covers 454 BRD IDs, 713 designs and 26 controls. The register and notice checks reconciled 817 fields and 119 copies, including internal references for replaced invitations. These are design and inventory counts. |

Independent implementation review found no blocking issue in the reviewed flow. Historical conflict checks depend on retaining the underlying records. A visible tab can retain previously disclosed text until it closes or becomes hidden. Staffing, monitored contacts, response deadlines, retention approval, live access, appeals and operational rehearsals remain open. No real safety duties were granted.

## Lightweight startup and native analytics recovery

**29 December 2026** · [Paired simulator setup](automation.md#paired-simulator-startup) · [Consent rules](../brd/membership.md#optional-analytics-and-attribution)

The isolated project started and resumed with PostgreSQL search selected and OpenSearch stopped. The Mac and Pixel 10 emulator received HTTP 200 from the health endpoint. Safari on the iPhone 17 Pro Max simulator displayed the same healthy API and dependency status. Both simulator windows were visible. A scoped service token and a scoped bucket listing succeeded. These checks did not exercise a member login or a search. The original project stayed stopped with its containers and volumes intact.

For TC-ANA-001-A and TC-DAT-005-A, the installed iPhone debug binary lacked the simulator signing entitlements. A signed in-place build reopened twice without a false save retry and preserved the existing analytics receipt byte for byte. Tests simulated unavailable secure storage, failed withdrawal, an ineffective marker deletion and a late read after refusal. All 348 mobile tests and 28 launcher and staff-fixture checks passed. Physical device failure injection remains separate.

Starting Metro after the backend hit the memory guard on a 16 GB Mac. Starting both clients first, then the backend, allowed the checks to complete. Memory pressure remained elevated during the combined run. The test backend was stopped afterward. Host video review tools were unavailable.

## Staff review duties, video playback and appeal capacity

**29 December 2026** · [Trust requirements](../brd/trust-operations.md) · [Test setup](automation.md#staff-assignments-playback-and-appeal-capacity)

| Check | Local observation |
|---|---|
| TC-ADM-003-A, TC-ADM-009-A and TC-VER-004-A | Fresh PostgreSQL tests exercised independent grants, supervisor-only assignment, conflicting revisions, withdrawal, reassignment, cross-case requests, timeline redaction and manual badge access. Unit tests also cover missing owners before signing or committing. |
| TC-VER-007-B, TC-MOD-004-A and TC-SCR-074-B | Staff component tests covered metadata, seeking, advancing video, playback errors, expiry, case switches, five clips, confirmation and bounded renewal. Ordinary token renewal retained a live review. Changed authority cleared it. Terminal requests have no preview controls. |
| TC-MED-006-B | At 63 unfinished public uploads the appeal and a new ticket could not both reserve the last slot. Both orders, a pending replay at capacity, separate document capacity, release and retry passed. Member web and native component tests kept the rejection visible on 429 and retried successfully. |
| Clients and fixtures | Frozen offline install, lint, type checks, both web production builds and 1,162 client tests passed. This includes 184 staff, 454 member web, 342 mobile and 182 shared package tests. 252 QA checks, five media checks and four capacity checks passed. Synthetic account cleanup tests cover lost issuer and database replies and collisions. |
| Browser | 26 Chromium checks passed on disposable services. Sixteen covered dashboard, ordinary media, assigned verification and redacted history at 1366 and 390 pixels in both themes with 108 uploads, 102 cases and 101 records per history. Six more checked supervisor isolation, both member decisions, private video confirmation, ordinary video playback and photo appeal. One member web and three Expo Web journeys passed. |
| Staff and API | The packaged API passed 44 Bruno requests and 86 checks, including the supervisor handoff. The staff session exercise passed MFA, application and issuer withdrawal and replay refusal. The database confirmed that approved Government ID evidence preceded booking. |
| Android and iPhone | A temporary Pixel 10 emulator and iPhone 17e simulator rendered the current native panel in both themes. A local fixture invoked the panel action, returned gRPC resource exhaustion, then accepted the retry. Both displayed the capacity message, retained the rejection and replaced it with the pending receipt. Another window interrupted the dark-mode captures. Visibility checks stopped the capture, and both screens were confirmed in view for the error and receipt. These were synthetic component checks in existing native hosts. Signed builds, physical phones and live device uploads remain separate. |
| Package | 633 API tests passed with no skips on a clean run. Coverage passed and a separate offline rebuild matched byte for byte. A preceding run overlapped workspace tests and failed one silent WebM inspection. All 36 encoder cases passed on the separate run with the original time limits. |

The browser checks and local fixtures cannot establish hosted staff provisioning, periodic access reviews, elevated authentication for exceptional changes or independent release approval. Direct links may remain usable for up to 60 seconds after withdrawal. Playback confirmation records the reviewer’s statement and the identity of the copy. It cannot attest to every frame viewed.


## Job addresses, sharing purpose and verification attachments

**29 December 2026** · [Privacy rules](../PII_CONSENT_POLICY.md) · [Reproduction](automation.md#job-addresses-purpose-and-verification-uploads)

| Check | Local observation |
|---|---|
| TC-CON-002-A and B | Before the fix a changed purpose created a grant with HTTP 201. PostgreSQL now rejects that request with 409, leaves it pending and produces no grant, notice, successful receipt or approval audit. Concurrent approval and matching retries preserve the original purpose. |
| TC-VER-010-A | The initial six-file request succeeded unexpectedly. The fixed API accepted exactly five files and 100 MiB, rejected six or one extra byte and retained the selected IDs in order. An omitted upload remained outside the request. The client starts unchecked, supports earlier pages and requires confirmation. |
| TC-JOB-004-A and B | Both search paths ignore private address fields. Unrelated viewers cannot fetch an address. The current assigned worker needs a live permission. Races between grants and an intervening block, stale decisions, failed verification, changed address, assignment withdrawal, cancellation and completion were exercised on fresh services. The worker never received coordinates. |
| Recovery and quotas | Both API replicas enforced the separate job address read limit. A delayed grant followed by an immediate return could display stale access. The new client waits for the outstanding write and reads fresh state. Verified timeout, retry and change of account with controlled transport. |
| Search | The 26 PostgreSQL search checks and the People contract passed. The [synthetic ranking pilot](../SCALING.md) assigns equal relevance to the two Pune postings because both share a public centre. No independent reviewer grades were added. |
| Clients | A frozen offline install, lint, type checks, member and staff production builds and 1,112 client tests passed. |
| Full API and package | With local workloads separated, all 619 tests passed with no skips. Coverage met the configured thresholds. The clean offline rebuild matched the tested JAR and dependency manifest byte for byte. Earlier attempts exposed an outdated document-size mock and timeouts while multiple test stacks were active. The corrected fixture and isolated rerun used the existing limits. |
| Packaged API | All 42 Bruno requests and 84 assertions passed against the verified package. The database check confirmed the worker proof and booking audit order. Filtering by the public city returned the job without the worker seeing its private street or coordinates. |
| Browser workflows | Five desktop member, five Expo Web and two admin journeys passed in Chromium against disposable services. One desktop rerun checked that the approval purpose is static while expiry stays editable. Both admin reruns used keyboard activation inside the test browser after the development overlay intercepted Sign out. Approval and rejection reached the intended member. |
| Native screens | A visible Pixel 10 emulator and iPhone 16e simulator exercised consent, document selection and address sharing in English in both themes with synthetic responses. After the pending-write fix, the Pixel passed both themes and the iPhone passed both address roles in light mode. The earlier iPhone dark-mode checks passed before that fix. Host memory pressure interrupted the rerun for the owner and worker. The Android harness omitted normal status bar styling. Live upload, release builds and physical devices remain separate checks. |
| Traceability | The catalogue covers 705 test designs for 453 BRD IDs and 26 controls, with 72 HTTP operations, 11 RPCs and four browser handlers. The register checks counted 765 fields and 118 copies. The 230 QA tests, five media checks and four capacity checks passed. |

The independent source review covered the changed API, database, permission races and client recovery. The reviewer rechecked the fixes. Public area accuracy and coverage, broader profile disclosure, evidence retention and the remaining launch gates still need sign-off.

## Worker verification and booking holds

**29 December 2026** · [Worker eligibility](../brd/marketplace.md) · [Evidence and badges](../brd/trust-operations.md) · [Reproduction](automation.md#applicant-and-telemetry-fixtures)

| Check | Local observation |
|---|---|
| API and packaging | All 608 API tests passed with zero skips, including 21 booking verification cases. Coverage checks passed. The tested JAR and dependency manifest matched a clean offline rebuild byte for byte. The full run used a fresh schema and an isolated issuer, inbox, scanner, storage, search and broker. A preceding parallel setup exceeded the search readiness timeout. The rerun used the same limits. |
| TC-APP-008-A | With fresh PostgreSQL, a member applied without a badge. Assignment and Start failed for missing, rejected, pending, withdrawn, mismatched, replaced or unsafe evidence. The other application, audit, inbox, outbox and command receipt counts stayed unchanged on denial. Approved Government ID and a current badge allowed progress. |
| TC-APP-008-B | Observed real lock waits in both orders of withdrawal against assignment and Start. A waiting Start receipt also completed after approval without deadlock. Held bookings suppressed Start and payment receipt on the assigned list. Replays preserved the hold. Report and eligible cancellation worked. Manual badge restoration left work paused. Staff reapproval restored the existing step. The hold blocked completion, payment acknowledgements and closure. |
| TC-VER-008-A and B | The staff flow tested withdrawal, replay, manual restoration and a fresh decision. Owner notices contained no evidence or document reason. Web component tests showed the current badge on self and public profiles when history disagreed or failed to load. |
| Live API journey | On the tested package, Bruno passed 42 requests and 84 assertions using disposable loopback services. For the closed booking, PostgreSQL confirmed a distinct reviewer, a matching evidence digest and that neither the assignment nor Start audit predated staff approval. The regression checks rejected remote targets and redirects. |
| Browser journeys | Nine member web and seven Expo Web cases passed in Chromium against isolated services. Three desktop cases required a focused rerun after the development overlay intercepted Sign out. The tests activated the enabled button with Enter and checked the signed-out state. Review used the exact submitted request in the staff portal. The Expo worker uploaded through a separate member web session. The browser run preceded the final database locking, notice timing, assigned-list and native radio adjustments. |
| Client regression | Frozen offline install, lint, types, member and staff production builds and 1,071 tests passed with disposable Redis. Media contributed 14, shared types 151, mobile 328, admin 139 and web 439. |
| Native screens | On a visible iPhone 16e simulator and Pixel 10 emulator, the actual booking and verification screens used controlled responses in English, default text, light and dark. Checked private worker guidance, neutral owner feedback, allowed cancellation and revocation, explicit selection of newer evidence, approval and restored Start. The first Android test host lacked the icon font. Both checkbox states rendered on repeat with the matching packaged font. Self and public profile badges appeared for approved fixtures and disappeared for revoked fixtures on both platforms in both themes. |

The QA, media and capacity suites passed 239 checks. Independent correctness and security review cleared the locking, list action and fixture destination changes after corrections.

These are local checks. Signed builds, physical phones, live native document transfer and the outstanding trade, evidence age and staff authority decisions remain open. No real identity documents were used.

## Email confirmation and package checks

**29 December 2026** · [Identity contract](../brd/membership.md) · [Link rehearsal](automation.md#email-link-expiry-account-isolation-and-replay) · [Package controls](cases/service-quality.md)

| Check | Local observation |
|---|---|
| TC-IDN-007-A on Android and iPhone | On a visible Pixel 10 emulator and iPhone 17e simulator, each new signup cleared the credentials and stayed signed out. The correct password before verification produced another email and no Home screen. A host fixture confirmed the replacement link through a disposable Keycloak realm and Mailpit. A fresh password sign-in on each device opened Home and showed “Your jobs and updates”. |
| TC-IDN-007-B in Chromium and WebKit | Each browser used a new pending account. An expired link failed. Signing in triggered a resend without returning credentials. The issuer refused the new link in another member’s session. In an isolated context the intended member confirmed once. A second click before expiry acknowledged the verified address without offering confirmation or setting an issuer login cookie. The other member retained both issuer cookies after the refused attempt and their own app account after both attempts. Only the intended member’s fresh sign-in returned that member’s identity. |
| Hosted access | Password reset through local mail capture passed on both browsers. Staff MFA and denial of renewal and replay after application or issuer role removal passed. |
| TC-PRF-008-A | The shared service parser passed tests for embedded commas, doubled quotes, blank fields and long malformed entries. A local comparison matched the previous behavior on 335,923 inputs of up to seven characters using commas, quotes, spaces, line breaks, nonbreaking spaces and a letter. The parser passed 14 checks on each of two visible Hermes test apps, an iPhone 16 simulator and an Android 17 emulator. These isolated runtime checks did not submit a profile edit. |
| Package inputs | Frozen installation and the package policy tests passed. A local Trivy filesystem scan of the tracked project with the updated lockfile reported no fixable high or critical findings. The early release allowance covers only node-forge 1.5.0. |

The native checks used local QA builds. Physical devices, signed release builds, opening the message from a phone mail app and external provider delivery remain open. The earlier notice-only run below records the state on 28 December.

## Cycle 2 — Email verification before member access

**28 December 2026** · [Identity contract](../brd/membership.md) · [Test procedure](automation.md#api-validation-and-uncertain-actions) · [Verification cases](cases/membership.md)

The final API run passed **586 tests with zero skipped** and all coverage checks. The tested JAR matched a clean offline rebuild byte for byte. The earlier service-listing results below predate the email requirement. Password registration returned a 202 verification notice with no session. Signing in before verification requested a second email and returned 403. Opening the new link in the disposable Keycloak realm enabled fresh sign-in. No member action is allowed before verification, including setup, app recovery and deletion.

| Check | Local observation |
|---|---|
| TC-IDN-007-A and TC-INT-001-H70 | Used a fresh PostgreSQL schema. Tests checked pending directory exclusion, matching the reserved subject and mailbox, missing and false proof, denial after prior setup, media denial, resend limits, delivery failure, staff sign-in and renewal. Dropping a resend reply left the subject unregistered and produced no duplicate delivery. Hosted proof and client sessions used controlled credentials. |
| Client regression | Lint, type checks and 1,051 tests passed across media, shared types, mobile, staff and member web. The hosted renewal tests covered a refused replacement and concurrent logout using local Redis. |
| Browser verification | Three Chromium journeys passed on member web and three on Expo Web. Both used Keycloak, an isolated Mailpit inbox and real confirmation links. Fixed the confirmation selector to recognize the issuer’s leading arrow. The long member ID stayed within the shared profile at 390 pixels after correcting grid and chip wrapping. Both service-editing and sharing journeys passed. |
| Staff and media | Bruno passed 42 requests and 84 tests. The first isolated setup lacked the private document fixture and a later run lacked a screening worker. Restoring the test PNG and running the worker with ClamAV allowed the real screening path to complete. |
| Native notice | The actual sign-in screen rendered the complete verification notice and controls in English at default type size on iPhone Simulator and Android Emulator in both themes. These four views used an isolated offline host. Its Android status icons were pale. Full native login and physical devices remain unverified. |
| Traceability | 453 BRD IDs, 702 cases, 26 controls, 127 cases linked to named assertions and 747 data fields. The QA, media and capacity suites passed 224, five and four checks respectively. The interface register covers 70 HTTP routes, 11 RPCs and four browser handlers. |

The temporary accounts, mailboxes and credential files belonged only to the test runs. A disposable local inbox does not qualify hosted delivery, link expiry, replay or account switching. Previously issued proof may last to token expiry plus clock tolerance. A Redis outage limits resend counting to each process. Identity release approval remains pending.

## Cycle 2 — Service listings and member IDs

**28 December 2026** · [Procedure](automation.md#member-ids-and-explicit-service-listings) · [Membership requirements](../brd/membership.md) · [Cases](cases/membership.md)

The isolated API run passed **577 tests with zero skipped**, including all 16 media lifecycle checks. Coverage passed. The clean offline rebuild matched the tested package byte for byte. PostgreSQL checks included job search, People, concurrent profile edits, screening leases and appeals.

| Check | Local observation |
|---|---|
| TC-PRF-008-A | Direct and hosted signup left the profile and worker postings empty. Retrying setup preserved the member’s selection. Changing or clearing a service updated worker eligibility, including on a saved continuation. An empty list supplied no implicit trade match to Discover. Exact member lookup and explicit job filters remained available. |
| TC-IDN-004-A and TC-PRF-006-A | The HTTP tests covered 3, 40, 41 and 64 characters, rejected invalid input including 2 and 65, and followed invitations through acceptance, sharing and denial after a block. A UUID-shaped public ID selected its owner even when another member had the same internal identifier. |
| Client checks | Lint, type checks and 1,010 tests passed across the media client, shared types, mobile, admin and web. Twelve isolated browser scenarios passed on desktop Chromium and phone-width WebKit in light and dark mode. These used synthetic responses. |
| Native screen checks | On iPhone Simulator and the Android emulator, both signup paths preserved invalid 65-character input for correction and sent the corrected 64-character ID once in lowercase. The hosted iPhone field needed a label layout fix after blur. Rechecks in both themes passed, including adding a service next to a name containing a comma and clearing the last offering. Android completed with software rendering after two emulator exits. The isolated hosts used synthetic transport. The agreement text was actionable but the checkbox icon was absent in the captures. Verify it in full app builds. |
| Catalogue and privacy | Traceability covers 453 requirements, 701 cases and 26 controls. 125 cases have named assertions. Checks passed for 746 privacy fields, 220 QA tests, five media tests and four capacity tests. The updated language inventory contains 2,575 candidates and 1,851 distinct strings. Only English was checked across the 30 namespaces. |

The initial boundary tests hit a shared loopback signup quota and an older consent test expected rejection at 41 characters. The signup fixture now has its own test quota. The consent rejection case uses 65. The production quota and independent admission tests are unchanged. A simultaneous browser fixture caused timeouts in five media cases, so the full service suite was repeated in isolation with unchanged limits.

Independent design, correctness and security reviews covered these changes. The evidence is local. Physical-device builds, translation approval and launch qualification remain separate.

## Cycle 1 — Account cleanup and video duration

**28 December 2026** · [Deletion procedure](automation.md#interrupted-account-cleanup) · [Video procedure](automation.md#video-duration-and-retry-recovery)

The final offline Maven verification passed **560 tests with zero skipped** and all coverage checks. It used a fresh schema, disposable services, a local issuer, ClamAV, FFmpeg and ffprobe. A separate clean build matched the tested API package byte for byte. Independent design and post-implementation reviews covered the sensitive changes.

| Check | Local observation |
|---|---|
| TC-ACC-005-A and B | After integrating both recovery commits, the new outage test failed with zero storage calls. With storage ordered first, the same PostgreSQL queue test made 34 calls across two passes over 17 keys. The first of two projections succeeded, the second stayed pending and the identity was removed once. The queue retained one target until search recovered. Separate tests covered late uploads, short truncated pages, missing receipts, retry deadlines and stale leases. |
| TC-REL-004-A and TC-REL-007-A | Tests rejected incomplete acknowledgements, wrong keys, redirects, missing projection heads and invalid alias registrations. Unconfirmed initialization was retried. Search recovery required a matching write receipt or a confirmed current revision on the same target. |
| TC-MOD-002-A, TC-MOD-003-B and TC-MOD-007-A | The real WebM encoder checks accepted 59 and 60 seconds and identified a 61-second source. The MP4 worker tests sent 59 and 60 seconds to staff review. At 61 seconds a 60 fps profile, a 1 fps job and a 1 fps private verification video each received one technical rejection and one alert. Replay produced no further processing, preview or policy appeal. Scanner outages, a lost lease and changed source bytes could not produce that verdict. |
| TC-MOD-011-A and Verify | All 965 client tests passed with the Redis fixture available. Media transport contributed 14, shared types 133, mobile 297, admin 138 and member web 383. Workspace lint and type checks passed. |
| Member web | Playwright passed 20 checks against the Verify page in desktop Chromium and mobile-width WebKit, both themes. Before submission, while pending and during review, a single warning identified the relevant video. Only the eight active-request checks showed when replacement becomes available. The warning cleared after replacement or approval. The harness used local fonts, synthetic sessions and media responses. No horizontal overflow or page errors appeared. |
| Android and iPhone | Twelve English checks passed in visible simulators across light and dark. The trim message appeared before submission and during a pending request with a second-page attachment. Only the pending case explained when replacement becomes available. The warning disappeared after approval. The first synthetic transport attempt did not load reliably. The passing runs supplied synthetic owner reads directly to the existing screen and restored both QA hosts and appearance settings. These runs exercised display state only. |
| Catalogue and language | The register covers 453 BRD identifiers, 701 cases and 26 controls. 124 cases link to named automated assertions. Inventory recorded 2,574 candidates, 1,850 distinct strings and 115 templates. Only the English source catalogue was checked across 30 namespaces. Privacy register checks and 219 QA, five media and four capacity tests passed. |

The first caption test assumed a 62-second subtitle would make MP4 report 62 seconds. In the local scanner image, MP4 reported the two seconds of actual picture while WebM included the subtitle. The revised regression checks both files. WebM exercises the inconclusive timing path and MP4 produces a short copy without captions. All 36 encoder tests passed in isolation.

An intermediate run recorded a clock jump and a consent expiry test accepted a timestamp that was meant to be in the past. The test now derives that timestamp from the database clock, retains the refusal assertion and checks for unwanted side effects. All 14 consent HTTP checks passed on rerun. The superseded run was stopped after overlapping local workloads timed out during video fixture creation.

The outage test used controlled storage and search responses and moved only fixture deadlines. Live provider erasure, deployed search permissions, signed-device uploads, language approval and rollout remain separate checks. Existing databases were left intact.

## Language readiness

### Discover and job details

**28 December 2026 · LNG-001 and LNG-004** · [Job wording](../language/messages.md#discover-and-job-details) · [Test procedure](automation.md#discover-and-job-messages)

| Check | Local observation |
|---|---|
| TC-LNG-001-A | The inventory covers 74 screens, 188 sources and 14 channels. It found 2,570 candidates, 1,847 distinct strings and 114 templates. Six new groups cover 342 job keys and 345 occurrences, including the three counts with separate plural forms. |
| TC-LNG-004-A, B and E | The English catalogue compiled with 30 namespaces. Tests exercised missing and changed labels, replaced formatters, both applicant totals, invalid counts, mixed scripts, unsafe response details and stale job actions. A regression test reproduced an account switch during lazy loading and verified that neither the new retry journal nor the network receives the old action. The shared form now reports field-specific limits and preserves drafts after invalid input. |
| TC-DSC-007-A, TC-APP-003-A, TC-APP-006-A and job journeys | 28 Playwright checks passed against the same corrected local web build. Coverage included populated lists, return position, retry, ranking, visibility, 101 applicants, private shortlists, assignment and cancellation. Desktop Chromium and mobile WebKit covered both themes for lists and recovery. |
| SCR-057 and SCR-061 | Pixel 10 and iPhone 17e simulators ran English job screens in light and dark. Each showed a mixed-script title and a public area, selected Recommended, opened the job, started an application and returned to the list. Twenty UI trees and captures covered five states per device and theme. The local harness used synthetic responses. It sent no application to a live service. |

The browser run initially found generic post validation. Repeating the list check also caught a route prefetch counted as a second search. The test now waits for the direct or session-proxied API response and still requires exactly one search request. The contract test caught the old plain-text reason in the reviewed signatures. The updated register covers 76 HTTP schemas.

The first phone harness interfered with native networking. The corrected runner supplies synthetic reads at the API boundary. The final Pixel run passed after restarting its unresponsive launcher. Both original test hosts and appearances were restored. Generic safety, media and profile surfaces, full translated journeys, assistive technology and release approvals remain open. No language has passed GAT-010.

### Staff review and audit

**28 December 2026 · LNG-001 and LNG-004** · [Wording and evidence](../language/messages.md#staff-review-and-audit) · [Setup](automation.md#language-readiness) · [Cases](cases/languages.md)

| Check | Local observation |
|---|---|
| TC-LNG-001-A | 74 screens, 183 sources and 14 channels. The inventory found 2,685 candidates, 1,836 distinct strings, 96 templates and approximately 9,503 words. Product and QA reconciliation remains open. |
| TC-LNG-004-A and TC-LNG-004-B | Six staff namespaces added 380 keys. The English catalogue compiled with 24 namespaces. Tests separated shown and total counts, including malformed arguments and all eleven digit and plural configurations without device formatting APIs. Invalid dates and unexpected error text did not appear as evidence. |
| TC-LNG-004-C | Chromium and WebKit passed 36 English, 32 expanded and 32 mirrored signed-out checks. Six separate staff MFA journeys covered navigation at 320, 768 and 1440 CSS pixels and all four workspaces at the narrow and wide widths in both themes. Expanded filter hints initially clipped. Persistent hints and wider rows passed the new selected-value width check. |
| TC-SCR-041-A, TC-SCR-042-A, TC-SCR-044-A, TC-SCR-047-A | A populated English fixture passed 48 read-only browser cases across Chromium, WebKit and containerised Firefox at 390 and 1366 CSS pixels in both themes. WebKit had missed a moving dashboard link while results loaded. The pending link now appears only with confirmed work. Offline retry, counts, private previews, filtering, pagination and switching members passed. |
| TC-LNG-004-E and TC-SCR-046-A | Component checks rejected altered instructions during a review, cleared private drafts and previews, blocked new writes and left reload and sign-out available. A mismatched audit response cleared prior history. The two staff role removal and replay checks passed separately. |

The final populated and role checks ran separately from the extended API suite after an earlier overlapping run lost a database connection and an identity probe failed. The layout fixture used unavailable media and empty verification states. The populated fixture used real local storage, synthetic uploads, documents and member histories. Decision submission was tested in components. These observations cover staff web only. The English review bundle is a candidate. The ten translations, independent approvals and deployed evidence remain outstanding.

### Member and staff navigation

**28 December 2026 · LNG-001 and LNG-004** · [Wording contract](../language/messages.md#navigation-wording) · [Layout checks](automation.md#form-layout-checks)

| Check | Local observation |
|---|---|
| TC-LNG-001-A | 74 screens, 180 sources and 14 channels. The inventory found 2,641 candidates, 1,796 distinct strings, 64 templates and approximately 9,394 words. Shared labels are counted once per feature. |
| TC-LNG-004-A | Eighteen message namespaces compiled. The English review file verified. Client tests covered staff access and sign-out, visible and spoken labels, theme values, Jobs and unread status. |
| TC-LNG-004-C member and staff web | The signed-out suite passed 36 English, 32 expanded and 32 mirrored checks. Six additional UI sign-ins used disposable local staff credentials with MFA. Chromium and WebKit checked both themes at 320, 768 and 1440 px. WebKit initially placed mirrored staff labels outside the compact screen. The corrected bar fits English single-word labels and reserves space when longer text wraps. The member menu retained the selected theme on reload. Selecting Posted by me showed My Jobs with one current child. |
| TC-LNG-004-C Android and iPhone | The visible Pixel 10 emulator and iPhone 17e simulator exercised the member shell at 320 points in both themes with all three samples. All 21 controls became visible after scrolling in each combination. The final 132 captures passed the bounds and theme checks. The run compared 1,358 accessible names and 384 captions. It checked the selected list after reopening the menu. |
| TC-UXQ-009-A | The production sign-in route used 573,781 decoded JavaScript bytes in each of five fresh Chromium sessions at 1440 × 900. The limit was 632,005 bytes. |

The native setup used a synthetic member, in-memory preference storage, a sign-out callback and route readouts. It used the actual shell and theme provider. No signed distribution, live account logout on a phone, spoken assistive technology or independent language review was tested. No additional language was activated.

### Hosted password recovery

**28 December 2026 · LNG-001 and LNG-004** · [Wording contract](../language/messages.md#hosted-recovery-wording) · [Rehearsal](automation.md#hosted-password-recovery)

| Check | Local observation |
|---|---|
| TC-LNG-004-A issuer | The compiler produced 23 English properties. The read-only checks verified the theme and six sign-in controls across two fresh realms, then five reset form labels and the intended form targets. Eleven Compose and Helm checks passed. |
| TC-LNG-004-A web | Chromium at 1440 in light and WebKit at 320 in dark exercised the actual member reset entry, empty input, matching and unknown accounts, one local email per reset, mismatched passwords, a successful change and reuse of the link. Known and unknown requests showed identical text. Both used links returned HTTP 400 with guidance on requesting a new link. The previous password failed and the new password opened authenticated Discover. |
| TC-LNG-004-A mobile rendering | The visible Pixel 10 emulator and iPhone 17e simulator showed the empty form in both themes at 411 × 845 and 390 × 763 CSS pixels. All five strings matched and the field and controls fit. The local relay supplied the rendered form and assets to read-only Android WebView and iPhone WKWebView probes. No phone submission occurred. Both original apps were restored. Android needed a relaunch to refresh its light appearance. |
| TC-LNG-001-A | The English inventory now covers 74 screens, 180 sources and 14 channels with 2,693 candidates, 1,799 distinct strings, 65 templates and approximately 9,400 words. |

The tests used disposable accounts and a local mail catcher. External mail, timed expiry, recovery limits, signed device handoffs, native iPhone recovery and independent language review remain open. No language was enabled.

### Longer labels and right-to-left forms

**28 December 2026 · LNG-001 and LNG-004** · [Form layout checks](../language/messages.md#form-layout-checks) · [Test instructions](automation.md#form-layout-checks)

At 320 CSS pixels, expanded instructions widened the member and staff pages. The member error also spilled outside its banner. Both forms now wrap long text. The member sign-in fields retain visible labels instead of repeating them in clipped placeholders. The first probe also counted empty decorative spans. The corrected measurement checks controls and their content while excluding empty spans.

| Check | Local observation |
|---|---|
| TC-LNG-004-C browser | Chromium and WebKit passed 76 checks in light and dark. Each of the three builds exercised member sign-in, registration and staff sign-in at 320 and 1440 CSS pixels. Four extra English checks covered compact labels and the FAQ hint. The tests checked direction, field focus, visible errors, horizontal overflow and whether form actions could receive a click. |
| TC-LNG-004-C components | Both generated samples passed the six recovery readers. Each reader also refused the mismatched English resource. Native tests exercised external field labels and wrapping actions at normal and 1.5× text scale. |
| TC-LNG-004-C simulators | The visible Pixel and iPhone tests used 320 logical units in both themes. The original labels and policy buttons could truncate even with their controls inside the screen. The updated forms kept labels above the inputs and let actions grow. QA collected 88 baseline and 132 final captures. Checks covered 48 final combinations of screen, platform, theme and sample, including scrolling, recovery and mirrored tabs. |
| TC-LNG-001-A | Removing a duplicate password prompt leaves 2,680 candidates, 1,787 distinct strings, 65 templates and an estimated 9,322 words across 180 sources. All 74 screens and 14 channels remain in scope. |

These checks cover layout and client-side validation. They use synthetic text and do not establish translated meaning, real Urdu usability, provider readiness or language approval.

### Member sign-in, staff MFA and session recovery

**27 December 2026 · LNG-001 and LNG-004** · [Sign-in contract](../language/messages.md#sign-in-and-recovery) · [Test instructions](automation.md#language-readiness)

The English inventory covers 74 screens, 180 sources and 14 channels. It records 2,681 candidates, including 1,788 distinct strings and 65 templates. The estimate of 9,325 words still needs review. The compiler checks 16 namespaces. The ten additional language catalogues and independent approvals remain outstanding.

| Check | Local observation |
|---|---|
| TC-LNG-004-A | A larger private catalogue exposed a partial pipe read on macOS. The compiler now waits for all bytes. Export and verification passed with multibyte input over 128 KiB. Truncated input failed. The private fixture used synthetic wording. |
| TC-LNG-004-E | Missing, stale and altered form instructions blocked new actions. Tests checked member access, hosted actions, staff sign-in, recovery and delayed replies. A phone login previously could resume when instructions returned during account confirmation. Recovery now discards the old attempt before allowing retry. |
| Member and staff web | Chromium and WebKit passed 32 checks across 320 and 1440 CSS pixels in light and dark. Sixteen empty-form captures checked field focus, theme and horizontal fit. Invalid codes included short, overlong and non-ASCII input. Component tests also checked leading zeros. |
| Expo Web | Eight cases passed on Chromium and WebKit in both themes. Checks covered a missing password, refused sign-in and clearing feedback on tab change. |
| TC-SES-002-A | Staff tests held the identity lookup open after MFA, removed and restored the instructions and verified that the grant was discarded without opening the dashboard. Two additional journeys completed staff MFA, navigation and logout with disposable accounts, one in each browser. The local service rehearsal verified six issuer labels in two realms, then denied renewed access and replay after role removal in either authority. This fixture allowed extra local login attempts for the UI matrix. |
| TC-UXQ-009-A | The Chromium production build measured a median of 572,623 decoded JavaScript bytes on member sign-in against the 632,005-byte limit. |
| Android and iPhone | The visible Pixel and iPhone simulators showed 30 final states per platform and theme, 120 in total. Tests removed the entire shared and native sign-in message sets separately, then restored each and retried. A shorter credential error removed an orphaned word on Pixel. Banners and actions fit. Retry stayed unavailable until delayed grants and account replies were discarded. These checks used app screens with synthetic responses. |

The local run passed 870 client tests, 214 QA tests, five media tests and four capacity tests. The native onboarding test now confirms that hosted renewal starts after a successful setup. Live external providers, signed devices, translated screens and human review remain open. No language gained launch approval.

### Direct registration and session confirmation

**27 December 2026 · LNG-001 and LNG-004** · [Registration contract](../language/messages.md#direct-registration) · [Local checks](automation.md#language-readiness) · [Registration and session cases](cases/membership.md)

The English reference now includes 29 registration messages, five recovery messages, nine native welcome and help labels and a shared sign-in confirmation error. The inventory covers 74 screen requirements, 177 sources and 14 channels. It found 2,672 candidates, 1,778 distinct candidates, 285 exclusions and 65 templates. The provisional count is 9,277 words.

| Check | Local observation |
|---|---|
| TC-LNG-004-A and TC-LNG-004-E | Chromium and WebKit exercised 320 and 1440 CSS pixels. Both themes showed the ID and password limits, directed focus to invalid fields and kept policy agreement separate from opening a document. A fixed analytics prompt intercepted policy links on compact WebKit. Moving it below the form restored access before an analytics decision. All four browser configurations reached signed-in Discover through direct registration against a disposable issuer. |
| TC-IDN-009-A | A delayed direct registration after hosted setup now returns the unconfirmed outcome and keeps the completed account. An interrupted confirmation directs the member to check sign-in before retrying. A repeated Expo Web export initially kept the preceding test API destination. After including public settings in Metro’s cache key, two consecutive builds used different local APIs without a cache clear. Both registered and signed out. |
| TC-SES-007-A | 53 web session tests covered identity confirmation, replacement logins, rotation and refused cookie writes. A mismatch cannot activate the new account. Neither an ignored write nor a thrown error may pair the new access token with a previous refresh token. Native tests rejected missing or conflicting subjects and public IDs and requested disposal of the new grant. |
| Android and iPhone | On visible Pixel and iPhone simulators, 32 installed states provided a comparison and 42 captures checked registration in isolation. A separate run used the candidate app entry point and synthetic responses. Across 24 states in light and dark, a mismatched public ID or subject prevented sign-in. Returning to sign-in after a tab switch showed an empty password field on both phones. Replaying the earlier submit action made no request. |
| Expo Web | All 20 browser scenarios passed, including four Expo Web cases. A new test caught an agreement that looked checked but exposed no checked state. The shared agreement control now exposes a single labelled checkbox with an explicit state on Expo Web. The phones retain the native Paper control. |
| Service recovery | The issuer-enabled Maven run passed 477 tests. Four media tests were skipped. Registration, auth recovery and runtime identity tests all ran. The disposable staff checks passed MFA and denied replay after separate application and issuer role withdrawals. |

The compiler checks 13 namespaces. Ten language catalogues and independent review remain outstanding. The registration checks provide no evidence of production delivery, social-provider callbacks or physical-device behaviour.

### Hosted member return and profile setup

**27 December 2026 · LNG-001 and LNG-004** · [Local checks](automation.md#language-readiness) · [Case designs](cases/languages.md) · [Setup contract](../language/messages.md#hosted-profile-setup)

TC-LNG-004-A and TC-LNG-004-E now cover the transition from hosted sign-in to profile setup. The English reference includes 23 setup and seven recovery messages. Across 74 screen requirements and 14 channels, the scan counted 174 sources, 2,689 review candidates, 1,774 distinct candidates, 285 exclusions and 65 templates. The provisional word count is 9,138. Independent English review remains open.

| Check | Local observation |
|---|---|
| Hosted member web | Chromium and WebKit made 12 password login returns through a disposable issuer and the packaged API. Eight setup visits checked interrupted sign-in, both themes at 320 and 1440 CSS pixels, separate policy links and unchecked acceptance. Seven visits signed out and one completed setup. Both engines also returned to authenticated Discover and opened deletion review. No deletion was submitted. |
| Session isolation | A test reproduced a stale setup tab attempting to sign out a replacement login. The fix keeps the original account binding. The regression now checks that no logout request is sent. Setup no longer presents guest sign-in or account creation links. |
| Android and iPhone | Twenty direct sign-in observations and twenty isolated setup observations passed on visible Pixel 10 and iPhone 17e simulators in light and dark. Setup covered normal, missing, stale, mismatched policy and restored states. The unchecked agreement is now visible on iPhone. The final hint keeps each character range together on both profiles. No native hosted login or live account creation was attempted. |
| Service and client checks | The API suite reported 480 tests with eight skipped and no failures or errors. All 674 client, 213 QA, five media, four capacity and eleven workload tests passed. Both charts, lint, type checks, the privacy register and traceability passed. The local issuer rehearsal also checked staff MFA, revocation from both role sources and replay denial. |

The eleven-language completeness check still fails because ten catalogues are missing. The local probes establish no independent translation approval, physical device, deployed provider, email, signed release or production HTTPS result. Keep TC-LNG-004-D open.

### Hosted sign-in labels

**27 December 2026 · LNG-004** · [Identity setup](../IDENTITY.md#hosted-login-wording) · [Local checks](automation.md#language-readiness) · [Cases](cases/languages.md)

TC-LNG-004-A checked the provider's inherited login theme and six English labels from the shared catalogue. The working copy from before the packaging change was rejected. The regenerated review matched the two login files in the packaged infrastructure chart. Packaged and source renders agreed with persistence on and off. All ten Helm workload checks passed. Compose and Helm mount the same resources read-only. Removing either file blocked chart rendering and changing either one changed the pod checksum.

| Check | Observation | Limits |
|---|---|---|
| Fresh Keycloak realms | The application realm rendered the expected username, password and sign-in controls. A separate empty realm also exposed registration, reset and the language menu. All six labels matched. | The second realm used an additional built-in locale solely to expose the English menu. No product language or registration policy changed. |
| Hosted form in two browsers | Chromium and WebKit passed 16 cases across both realms, 1440 and 320 CSS pixels, light and dark. The form followed the preferred colour scheme. No clipped controls, overflow, broken assets or unexpected external requests appeared. | The browser probes used the built-in account client and submitted no credentials. The app's own redirect, mail and external provider flows require separate checks. |
| Staff sessions | Two local rehearsals passed MFA, renewal, removal of the role in the application and at the issuer, and replay denial. | Separate temporary staff accounts on loopback. No existing realm or cluster was changed. |
| Native sign-in | Both visible simulators showed the existing English form in light and dark without clipping. The unsigned iPhone build retained its analytics storage recovery message. | The app inputs were unchanged. These were installed direct sign-in screens, separate from the hosted browser checks. |

TC-LNG-004-D remains open. The local checks cannot qualify deployed clients, signed packages, other languages or independent human review.

### Private language review and sign-in checks

**27 December 2026 · LNG-001 and LNG-004** · [Review procedure](../language/messages.md#inspect-one-language-privately) · [Reproduction](automation.md#language-readiness) · [Cases](cases/languages.md)

TC-LNG-004-A exercised the English reference and synthetic fixtures for the other ten locale tags in temporary workspaces. Each private review file matched its own digest, eight generated modules, shared formatter and six issuer labels. Repeating the export preserved the original file. A stale source, changed candidate, changed formatter, invalid encoding, damaged or missing evidence, redirected path and overly broad permissions all failed safely. The tests found no delivery edits or private marker in diagnostics. All eleven message tests passed. The complete language check still rejected the ten missing catalogues.

The following checks used clean local builds from `987247a` with no live accounts. All browser and simulator layout checks used light and dark themes.

| Surface | Result | Scope |
|---|---|---|
| Staff sign-in | Chromium and WebKit passed all 12 checks at 1440, 390 and 320 CSS pixels. The code prompt fit at 320 pixels. Six generated issuer properties matched the English source. | Empty form, accessible names, layout and sampled bundle text. No live issuer, MFA submission or speech test. |
| Member web | Twelve inbox sessions and 165 count comparisons passed. All 24 malformed inputs were rejected. Five cold member sign-in samples each used 567,053 decoded JavaScript bytes. | Synthetic responses, Chromium inbox sessions, Chromium, WebKit and Linux Firefox count checks. Sampled staff, native, deletion and inbox text stayed out of direct and hosted sign-in scripts. |
| Android and iPhone | The visible Pixel 10 emulator and iPhone 17e simulator passed 220 count comparisons, 40 English renderings and 32 invalid input checks. Both ordinary apps returned to sign-in. | Isolated Hermes tests. The earlier blank Pixel background did not recur on cold restoration. No physical phone or translated screen qualification. |

The review file does not establish what was deployed. TC-LNG-004-D remains open for human approval, the packaged clients and the deployed identity provider.

### Whole alert counts and mixed text

**27 December 2026 · LNG-004** · [Integer rules](../language/messages.md#whole-alert-counts) · [Reproduction](automation.md#language-readiness) · [Cases](cases/languages.md)

TC-LNG-004-B used synthetic labels for all eleven locale tags. Node 24.16.0 with ICU 78.3 provided the expected forms and ungrouped digits. The compiler and runtime checks used 204 counts per tag, covering 0 through 200, 1,000,001, 1,234,567,890 and the largest safe integer. All 2,244 combinations passed for the generated badge and inbox with the global formatting APIs unavailable.

| Check | Observations | Limits |
|---|---|---|
| Browser engines | Chromium, WebKit and Firefox each passed 55 valid and eight invalid cases. WebKit’s built-in digit formatting differed from the reference for Bengali, Marathi and Urdu in 15 cases. The shared formatter matched the reference in all 165 valid cases. | macOS Firefox timed out on launch. Firefox coverage came from an offline Linux Playwright container. These were isolated helper checks. |
| Native engines | The Pixel 10 emulator and iPhone 17e simulator each rendered 55 comparisons per theme. All 220 matched. Invalid inputs failed safely and a mixed Malayalam and Urdu name with a supplementary character retained its direction boundaries. | Standalone Release probes. Both Hermes runtimes lacked native plural rules. No physical phone or translated-sentence qualification. |
| Member web | Twelve English inbox scenarios passed across owner and worker roles, three widths and both themes. Five cold Chromium sign-in samples each measured 567,053 decoded JavaScript bytes, 866 above the earlier build and 64,952 below budget. Both member login variants excluded sampled deletion, staff, inbox and native-only wording. | Synthetic inbox responses. Bundle samples cannot establish that every possible unrelated string is absent. |

A fresh run of TC-LNG-004-E on the parent commit passed 24 Chromium scenarios and 24 isolated native observations without any live deletion. The Pixel briefly displayed a blank background immediately after the test fixture was replaced. A cold relaunch and two warm reopens showed the normal sign-in screen. Follow up if this occurs during ordinary use.

The pilot still serves English only. The ten additional languages require approved messages, full layouts, assistive checks, deployed issuer comparisons and independent acceptance. GAT-010 and TC-LNG-004-D remain open.

### Account deletion and message integrity

**27 December 2026 · LNG-001 and LNG-004** · [Message contract](../language/messages.md) · [Cases](cases/languages.md) · [Reproduce](automation.md#language-readiness)

The eight English modules include separate deletion and recovery wording. The refreshed inventory covers 74 screens and 172 source files, 2,697 candidate occurrences, 1,772 distinct strings, 284 protocol exclusions and 65 templates. The provisional 9,094 words comprise 8,447 critical, 179 high and 468 standard. The 18 language cases include 11 with local automated mappings. Seven still need human, system or qualification evidence.

| Check | Local result | Limits |
|---|---|---|
| Member web | 24 Chromium scenarios passed at 320, 390 and 1,440 pixels in both themes. Guest and synthetic member views rendered. Changing or removing required wording after confirmation blocked submission, removed controls and required a fresh confirmation after reload. No write requests occurred. The five-run login median was 566,187 decoded JavaScript bytes against a 632,005-byte budget. | Intercepted responses. No live account deletion or issuer session. |
| Android and iPhone | 24 observations across the visible Pixel 10 emulator and iPhone 17e simulator covered six states per theme on each. Missing and stale text blocked the action. Restoring the resource required a fresh review. The harness recorded zero deletion calls. | Isolated card with simulated requests. iOS used an unsigned simulator Release shell. Physical phones and normal signed storage remain open. |
| Compiler | The symlinked entry point ran checks. The suite rejected altered module and issuer files, invalid envelopes, changed protected words and pseudo-localised release inputs without exposing the test marker. | A separately retained test digest rejected changed but internally consistent files and a changed formatter. Restoring the original files passed. Real review records and packaged releases still need independent verification. |

TC-LNG-004-E covers local component safety. TC-LNG-004-D remains open for release evidence. The all-language check still rejects the ten missing catalogues. Independent English review and launch approval remain outstanding.

### English source review and message pilot

**22 December 2026 · LNG-001 and LNG-004** · [Message contract](../language/messages.md) · [Reproduce](automation.md#language-readiness)

This review covers part of the English reference. It used signed-out sessions and synthetic signed-in inbox responses. At that point the 17 language designs included ten cases with local automated mappings. Seven still needed human, system or qualification evidence.

| Surface | Observations | Limits |
|---|---|---|
| Member and staff web | 84 Chromium scenarios at widths 1,440, 390 and 320 in both themes, 124 screen and accessibility snapshots per comparison build and 24 focused fit probes. At 320 pixels the username hint went from 223 to 143 pixels in 196 available. The FAQ hint went from 206 to 118 pixels in 194 available. The duplicate compact brand disappeared. Sign in on signed-out Discover cleared the bottom bar. | Synthetic local provider buttons and destinations only. No external sign-in. TC-UXQ-009-A passed in five fresh Chromium contexts. The median was 566,187 decoded JS bytes against a 632,005-byte limit. Direct and hosted member login requests excluded the tested staff, inbox and native-only wording. |
| Member inbox | All 12 Chromium combinations passed across owner and worker roles, three widths and both themes. Checked zero, one and two unread, unavailable counts, failed writes and recovery, unread filters, seven action destinations and a revoked assignment. A response for a different recipient cleared the inbox. | Intercepted browser responses exercise rendering and recovery. Live delivery and server authorisation still need separate tests. |
| Android and iPhone | A Pixel 10 emulator and iPhone 17e simulator reproduced a stale sign-in error on registration and an analytics panel obscuring Create account. Both fixes passed in light and dark themes. The gap above the panel measured 225 pixels on Android and 85 points on iPhone. The policy reader opened on both. | Android used an arm64 Release APK with 16 KB pages. iPhone used rebuilt Hermes bundles in an unsigned simulator Release shell and exercised the storage recovery panel. Normal signed keychain storage and physical phones remain open. |
| Alert counts | Separate Release probes on both simulators confirmed Hermes lacked plural rules. The actual English badge and inbox helpers displayed 0, 1, 2, 21 and 1,000,001 correctly without grouping and rejected negative input. Web navigation and inbox hooks recovered from six invalid count cases to a verified zero. | Synthetic formatter screens only. Signed-in native delivery and plural support in the other languages need separate checks. |
| Hosted sources | Inspected 24 login and seven mail templates in the pinned Keycloak theme bundle. Matched six candidate login keys to template references. The English login files lacked the language menu label used by the templates. The generated properties include it. Both one-time password policy variants had source labels. | Static comparison only. Hosted language selection, MFA, real recovery messages and accessible delivery still require testing. |
| Shared resources | Six English feature modules and issuer inputs passed the resource and pseudo-localisation checks. The completion check rejected the missing ten language catalogues as intended. The revised inventory has 170 source files, 2,696 candidate occurrences, 1,769 distinct strings, 284 protocol exclusions and 65 templates. | The provisional 9,067 words include 8,420 critical, 179 high and 468 standard. Counts exclude unreviewed hosted and other external materials. Human review remains open. |

The local regression runs passed 618 workspace tests, 196 QA tests, five media tests, four capacity tests and seven focused Playwright tests. No launch clearance or independent linguistic review is implied.

### Initial inventory

**22 December 2026 · LNG-001–003** · [Reproduce](automation.md#language-readiness) · [Acceptance cases](cases/languages.md)

The local QA suite passed 191 tests. The media and capacity suites passed five and four respectively. Catalogue and privacy checks passed. Seven of the thirteen new language cases have local automated assertions. The remaining six require human, system or qualification evidence.

| Check | Observed locally | Still required |
|---|---|---|
| TC-LNG-001-A/B | 74 screen requirements, 166 source files, 14 additional channels and 23 active alert types. The scanner found 2,733 candidate occurrences and excluded 267 protocol entries. Local generated inputs included three iOS usage descriptions and six Android permission declarations. | Inspect every rendered state, generated output, accessible alternative and hosted handoff. Collect redacted evidence and obtain the English freeze. |
| TC-LNG-002-A/B | Reconciled 32 purposes and 117 copies. The synthetic Punjabi example challenged stale content, missing choices, a changed purpose, substitution and offline acceptance across the proposed 23 choices. | Privacy lead and India counsel must decide applicability and sign off. Test immediate access and enforcement before affected collection. |
| TC-LNG-003-A/B/C | Checked 25 proposed terms and 11 role pairs. Synthetic reviews caught self-approval, reversed meanings, missing specialists and stale decisions. | Assign qualified people, obtain quotes and run independent reviews on the actual material. |

The 1,770 distinct candidate strings contained an estimated 9,083 translatable words and 65 templates. At the highest assigned risk per string, critical accounted for 8,430 words and 57 templates, high for 179 and one, standard for 474 and seven. Mixed files use conservative risk. Reconcile missing, repeated and split messages before pricing. No language has been certified. The launch matrix and all 110 translation directions remain unexecuted.

## Interrupted account cleanup

**22 December 2026 · ACC-005, REL-004 and REL-007** · [Reproduction](automation.md#interrupted-account-cleanup) · [Operating procedure](../IDENTITY.md#account-deletion)

The initial checks reproduced an enqueue timestamp before a concurrent upload reservation, premature completion with no targets, and incorrect success after a short truncated listing or a duplicate version acknowledgement. Search tests also reproduced unconfirmed writes and replay without checking the current revision.

After correction, the full Java run passed 505 tests with zero failures, errors or skips. That total includes 45 tests across the nine focused suites. The run used disposable local services, including Keycloak, PostgreSQL, object storage, JetStream, OpenSearch and ClamAV.

- An HTTP deletion paused at the simulated issuer while a member reserved an upload. The database recorded enqueue after that reservation. The owner lost profile access. The worker set the second pass exactly 16 minutes from enqueue. A signed PUT then succeeded. An early worker left it intact. After advancing the fixture deadline, the next pass removed the upload, preserved an adjacent key and cleared the raw subject.
- A second worker could not take a live lease. After expiry it took over, hit a controlled outage and scheduled a one-minute retry. A late response from the first worker could not move the checkpoint. Both passes finished with a single issuer removal. The 35-target fixture also resumed at the last confirmed key.
- Controlled S3 replies exercised a short truncated listing and a missing acknowledgement. Two further regressions reproduced a key-only delete for absent and blank version IDs. All five storage response cases passed after the fix, including an explicit `null` version string. The scoped object store also passed the real two-page version and delete-marker test. Controlled search replies rejected wrong targets, revisions, redirects and incomplete results. The live OpenSearch and JetStream test passed duplicate delivery, deletion, shadow rebuild and rollback.

The timing exercise moved only test deadlines. It did not wait 16 minutes or test an upload still streaming after the final sweep. Deployed identity and storage behaviour, linked-provider cleanup, search permissions and signed-device recovery remain open.

## List query budgets

**22 December 2026 · NFR-007 and TC-NFR-007-A** · [Reproduction](automation.md#list-query-budgets) · [Earlier browser runs](#discover-and-worker-lists)

The HTTP exercise sent 48 successful page requests through the application and three requests after removing the viewer’s legal acceptance. Each refusal returned 403 after one membership read. The successful requests returned exactly the expected Pune cards with no duplicates or partial pages. The test used PostgreSQL, Redis and a simulated JWT decoder. No query text, cursor or viewer identifier is needed in the measurement output.

| List | Reads on first / next page | Response bytes for 1 / 10 / 25 cards | Observed range per page |
|---|---:|---:|---:|
| Discover · Newest | 6 / 6 | 364 / 2,470 / 6,249 | 8.1–235.3 ms |
| Discover · Recommended | 8 / 3 | 378 / 2,565 / 6,484 | 5.9–197.6 ms |
| Workers | 3 / 2 | 257 / 1,796 / 4,586 | 4.8–31.3 ms |

Read counts and response sizes held at both 100 and 1,000 records per list. The 25-card figures sum two bodies. Worker handles include the HTTP test’s unique cohort prefix. Times include startup effects, the recorder and loopback transport. They do not measure device rendering or forecast production latency. A separate JDK 21 control added one read per worker in a disposable copy. The ten-card search correctly failed at 13 reads against a budget of three.

The database exercise replayed 108 selected query plans. Each of 12 independent database copies started with zero resident PostgreSQL buffers. The table sums measured execution-stage blocks by search, including any continuation. No immediate repeat loaded another block. The run did not flush the operating system cache.

| SQL stages | First-pass shared reads at 100 records · 1 / 10 / 25 matches | At 1,000 records · 1 / 10 / 25 matches |
|---|---:|---:|
| Newest | 35 / 35 / 36 | 37 / 37 / 38 |
| Workers | 29 / 29 / 31 | 31 / 46 / 58 |

Worker search with 25 matches read more blocks in the larger fixture even though its estimated scan visits fell from 2,865 to 255. Worker detail lookup avoided scanning the full 1,000-row directory. The read-only plan exercise excludes membership, paging setup, Recommended and application timing. Signed phones, network profiles, cold device startup and representative load remain open.

The production member web build passed all 24 cases with local Keycloak, PostgreSQL and Redis. Chromium and WebKit each ran the 390 and 1,440 px layouts. Across 96 searches there were exactly 128 measured page requests, with no extra profile, count or media requests. The browser fixture used shorter worker handles than the HTTP test. Decoded body sizes were unchanged across engines and inventory sizes.

| List | Bytes for 1 / 10 / 25 cards | Chromium, 25 cards at 100 → 1,000 records | WebKit, 25 cards at 100 → 1,000 records |
|---|---:|---:|---:|
| Newest | 365 / 2,471 / 6,251 | 125 → 130 ms | 206 → 203 ms |
| Workers | 237 / 1,596 / 4,086 | 513 → 504 ms | 348 → 329 ms |

Each browser time is the median of four observations across two widths and two passes. Each observation sums both pages from button action through visible card checks and two animation frames. It includes Playwright overhead. A first run failed at the expected search limit boundary without recording the HTTP status. Redis then confirmed 76 reads per inventory, including 12 initial Discover loads. With a fresh quota window between sizes all cases passed without retries or increased limits.

All 12 [native component cases](automation.md#native-list-requests) passed across the Android and iOS configurations. The 18 filtered searches, including changes to Recommended, issued 24 list requests. Six 25-card results used a continuation. Six initial Discover reads and 18 relationship reads were independent of the result size. No per-card fetches occurred. Host controls and network responses were simulated. Physical device and inventory-dependent native performance remain unverified.

## Staff role withdrawal

**22 December 2026 · SES-002, ADM-001, REL-004, SCR-039 and SCR-040** · [Exercise](automation.md#renewal-and-sign-out-races) · [Operating limits](../IDENTITY.md#withdrawing-staff-access)

- Five Java regression cases initially failed. Staff sign-in could overwrite an existing role even after a withdrawal. Six focused suites passed 66 tests with disposable PostgreSQL and Keycloak, including a login blocked behind a role update, member identity conflicts and a cleanup outage. The failed login returned no credentials. A sixth regression reproduced a missing error code after issuer role loss. All 22 authentication tests passed after the fix.
- The [real MFA exercise](../../tests/overload/staff_renewal.mjs) used separate temporary staff identities. The first made an authorised decision on a control request. After the application role changed, the existing token received 403 on the other pending decision and the next queue read. Renewal returned 403, replay returned 401 and a fresh MFA sign-in returned 403. The request stayed pending. No badge, review notes, decision audit or notification changed.
- After either withdrawal, renewal and a fresh MFA sign-in returned 403 with `STAFF_ACCESS_UNAVAILABLE`. Neither returned credentials or left an issuer session. Replaying the old grant returned 401. After issuer-only withdrawal, the old bearer still worked on the identity endpoint for part of its remaining lifetime. Five rehearsals with a 30-second test token measured the interval between the last successful read and first denial. These intervals were 85.523–87.533, 85.413–87.421, 85.711–87.719, 87.513–89.528 and 87.479–89.488 seconds after the removal command returned. The last run also checked that the service secret never reached the staff test process and the fixture created no dotenv file. The measurements include clock tolerance and polling delay. They apply only to the disposable realm.
- Two admin component cases initially left a private draft visible after denial. The replacement behaviour closes the review, ignores an earlier identity response and checks permission without replaying a decision. Transport tests cover HTTP and media denials, a changed token, a replacement login and an outage.
- Three further component cases reproduced missed 401 and 403 responses from the first Dashboard media request and missing administrator guidance on a refused renewal. After the fix all 64 admin tests passed.
- Production admin builds passed 36 browser cases at 320, 390 and 1440 px in both themes. After role withdrawal, refreshing an empty verification queue removed the workspace and navigation. Chromium and WebKit tested **Retry access check** and Chromium also tested **Sign out**. Reload stayed signed out. Six Chromium cases verified administrator guidance on fresh MFA sign-in after application withdrawal. Twelve Chromium and WebKit cases verified the same guidance and an empty issuer session list after issuer-only withdrawal. No horizontal overflow was observed.
- The local pre-push checks on `cb0822d` passed lint, type checks, 597 workspace tests, 182 Python tests and an identical API rebuild. The standard Java run passed 470 tests and skipped eight optional cases.
- Two production member web processes sharing Redis passed renewal, logout, lease loss, account isolation and caching checks. On the same build, the [login budget check](../../tests/capacity/login-budget.mjs) measured 568,070 decoded JavaScript bytes in each of five fresh desktop Chromium contexts, 63,935 bytes under the limit.
- An overlapping run hit an unavailable issuer, a concurrent review response of 503 instead of 409, and a video tool timeout. A fresh run with all services enabled and no competing suite passed all 479 Java tests without skips or changes to timeouts. This includes the same tests as the standard run plus optional services and both orderings of logout and renewal. Count the two runs separately.

The pending record was verified through the API. Component tests covered the open draft. The browser checks used a clean queue. Deployed issuer timing, accepted access windows, role separation and signed-device checks remain open.

## Hosted session expiry and staff renewal

**22 December 2026 · SES-002, SES-006, SES-007 and REL-004** · [Reproduction](automation.md#renewal-and-sign-out-races) · [Recovery rules](mutation-recovery.md)

- Five regressions failed before the fixes. A delayed onboarding check issued sign-in cookies after expiry. A delayed Redis write removed a valid login after the replacement expired. Both callbacks now leave the previous login alone at expiry. A timely replacement still retires it. Renewal returned a bearer exactly at expiry and one millisecond later. Relative Redis expiry also drifted from the original deadline. The corrected tests use a controlled application clock and real Redis. A shorter grant moves the deadline earlier. A longer grant cannot extend it.
- A separate [Redis retirement test](../../web/src/lib/server/login-replacement.test.ts) reproduced deletion of the prior login when Redis was already past the deadline but the application clock was behind. Redis now checks its own time before deletion. All 42 callback and renewal cases passed. If a valid deletion already committed, a late acknowledgement must never restore the old login.
- The [two-process check](../../tests/overload/web_cache.py) passed repeatedly with a production web build, shared Redis and a simulated issuer. Six reads shared a single renewal. Logout on the other process during exchange and loss of the lease each prevented the late reply from restoring access. Both servers denied the ended login, cleared the reservation and continued serving a separate login for the same member.
- The [staff rehearsal](../../tests/overload/staff_renewal.py) passed in two fresh Keycloak realms. A generated administrator signed in with MFA and renewed successfully. After removal of the direct role, renewal returned 403, the issuer session list was empty and replay returned 401. Neither denial returned a credential. The role check uses the client’s active session list to confirm the original login. The harness refused an invalid container reference and a missing fixture.
- Local validation at `993d463` passed lint, type checks, 589 workspace tests including 253 web tests with Redis, 172 QA tests, five media tests and four capacity tests. The API rebuilt byte for byte. The two-process test refused optimized Python as expected. Traceability covers 449 requirements, 683 cases and 26 controls.
- The standard Java run passed 464 tests and skipped eight without optional fixtures. Two separate runs of the six affected classes passed 48 cases each with no skips using disposable Keycloak, PostgreSQL, Redis, storage and media tools. Enabling the [issuer race](../../api-java/src/test/java/com/illamhelp/api/AuthRecoveryHttpTest.java) exercises both logout orderings. These runs overlap the standard suite.
- The [login measurement](../../tests/capacity/login-budget.mjs) used the production web build and five fresh Chromium contexts at 1440 × 900. All five measured 567,964 decoded JavaScript bytes, 64,041 below the 632,005-byte limit. This measures initial script size only.

The staff rehearsal tested renewal. It did not measure the lifetime of an already issued bearer or exercise revocation during a pending decision. The multi-process browser-server check still needs a deployed issuer rehearsal. Signed devices, direct password credential storage and offline recovery remain open.

## Job posting recovery and staff navigation

**22 December 2026 · REL-004 and UXQ-004** · [Recovery matrix](../../tests/playwright/README.md#recovery-matrix) · [Mutation inventory](mutation-recovery.md) · [Staff checks](automation.md#staff-backlog-and-media-safety)

- Ten client examples initially failed after a lost job reply followed by denied access, or an incomplete success response. A separate test reproduced a second key when a retry began in the same turn as a denial. Web and mobile now retain the original key through an uncertain 403 or 404 and request a fresh key after confirmation. The tests also cover restart, failed storage cleanup, a missing poster ID, inconsistent job details and recovery after the booking progressed.
- Twelve member browser checks covered 390 and 1440 px in light and dark themes. Going offline before sending kept the draft and its connections-only audience. After reconnecting and checking the list, one explicit submit produced one job. The review link opened that job’s applicants. The separate four-case [HTTP suite](../../api-java/src/test/java/com/illamhelp/api/jobs/JobRecoveryHttpTest.java) exercised recovery after a real database commit and changes in access.
- Forty-eight staff browser checks covered 390 and 1366 px in both themes with a disposable staff login and MFA. Dashboard showed 108 uploads, 106 pending, one approved and one rejected. Filtering the five oldest uploads kept those counts intact. The sixth ID did not match. Keyboard reset restored focus. The layout checks included 719, 720 and 1440 px and reduced motion. Returning offline initially left Firefox loading past the test deadline. The four reads now share an eight-second deadline. Retry restored the counts and preview.
- Moderation and verification checks exercised protected previews, server search and paging. Each of the three Audit histories reached entry 101. Page filters remained independent, cleared on page and member changes and left paging available after a miss. The title stayed opaque above scrolling records.
- The browser runs used local production builds, Chromium and WebKit on macOS, and headless Firefox on Linux through a matching loopback Playwright server. Local macOS Firefox failed to launch. Lint, type checks and 582 workspace tests passed with Redis. The Java build passed 464 tests with eight optional identity and media tests skipped. The Python suites passed 172 QA, five media and four capacity tests.

These checks cover selected recovery and navigation paths. Physical Android and iPhone checks, wider screen coverage, live role changes and the remaining concurrent mutation cases are still open. No hosted deployment or release sign-off.

## Incident reporting and log retention

**22 December 2026 · IND-006, IND-007 and OPS-013** · [Run the exercises](../privacy/drills.md) · [Paired files](incident-drill.md#exercise-log-and-closure)

- The three focused suites passed 27 tests. The full Python checks passed 172 QA, five media and four capacity tests. The catalogue linked the cases to their assertions across 449 requirements, 683 cases and 26 controls.
- In the simulated June 2027 incident, the CERT-In receipt at 15:00 IST passed and the next microsecond failed. Handover preserved the original clocks. The two affected recipients and Board required separate receipts. A failure on one primary route needed escalation and alternate delivery. An unrelated recipient, missing protective steps and an unresolved failure each prevented closure.
- Both the ordinary and extended Board timelines passed through the paired CSV checker. A request alone, an altered grant, a missed deadline, a reused receipt and premature closure failed. Malformed timestamps and an unclosed CSV field were rejected. A synthetic private input marker stayed out of the error output.
- The temporary log store kept the exact 180-day boundary and removed the eligible record a second later. A longer schedule and a scoped hold survived normal rotation. Missing or drifting time and a future event paused deletion. Revoked access and unverified mock storage locations prevented retrieval.

The collection check remained blocked for 22 December 2026 and 13 May 2027. All delivery, time, location and approval records were simulated. Named contacts, authorized routes, actual storage and clock evidence, applicability review and independent sign-off remain open.

## Operational alerts and incomplete scans

**21 December 2026 · OPS-008, OPS-013 and MOD-004** · [Reproduction](automation.md#operational-alerts) · [Tabletop](incident-drill.md) · [Scanner checks](../SEARCH_MODERATION.md)

- A disposable two-replica API run paused PostgreSQL for 60 seconds. The local receiver opened and acknowledged one incident at 1.647 seconds. It recorded recovery at 60.562 seconds from the start. Liveness and startup remained healthy. The test made 882 probe requests. Both replicas recovered within 0.210 seconds of the recovery check.
- The synthetic admission series opened one Apply alert after five consecutive one-minute increases. The primary missed acknowledgement. The backup received the escalation at 420 seconds, acknowledged it and received recovery at 480 seconds. Nine tests covered the receiver and tabletop, including unknown readings, counter resets, label boundaries, stale acknowledgements, incomplete custody, missing or reused privacy receipts and late updates.
- Staff could filter the real rejection counters by lane and HTTP or gRPC. Anonymous requests, members and a staff account whose role changed during the session were denied. The full local Java verification used disposable identity, storage, broker, database, scanner and media fixtures. All 473 tests passed without skips.
- The network-isolated scanner recognized a harmless test signature at the end of a 100 MiB stream and denied one extra byte. The loaded signature database passed a 24-hour exercise limit and failed a one-hour limit as expected. The rendered settings remained active across a fresh claim, restart and signature reload in a disposable kind cluster. All 33 permitted and 33 denied synthetic paths and DNS passed.
- An incomplete verdict and a scanner outage each left the upload private through retries and operational hold. No malware rejection notice was sent. The control case allowed review after successful rescreening.

The alert receiver and incident approvals were simulated. Deployed routing, responder acknowledgement, business approval, signature update delivery and a production freshness policy remain open.

## Infrastructure image replacements and scanner startup

**21 December 2026 · STD-007, QAQ-003, QAQ-005 and OPS-006** · [Image checks](automation.md#image-inventory-and-release-checks) · [Startup checks](automation.md#workload-isolation)

We compared the previous and replacement digests with the same local Trivy database on Linux AMD64 and ARM64. Counts include repeated package findings. Both architectures gave the same results for the three replacements. No new high or critical package and advisory pair appeared.

| Image | Previous high | Replacement high | Critical before and after |
|---|---:|---:|---:|
| Redis | 26 | 9 | 0 |
| curl | 47 | 5 | 0 |
| ClamAV | 145 | 64 | 1 |

Across the eleven current AMD64 pins, the inventory fell from **430 to 290 high findings**. Two critical findings remain. The three candidate PostgreSQL builds checked still had critical findings. We kept the current PostgreSQL pin and did not expand the routine exception. The routine scan passed all eleven images. The publication policy blocked all eleven on findings. No scan failed to execute. App workflow fixtures distinguished findings, scanner errors and an inventory error after a file was written. Each failure stopped evidence creation and kept raw diagnostics out of the job log.

- Both charts passed lint. Eight rendered workload tests and five offline service tests passed. The restricted curl hook reached three loopback endpoints. Redis and NATS rejected anonymous access. OpenSearch passed authenticated readiness.
- With an empty mount and no network, ClamAV originally exited while fetching its initial database. Seeding missing databases from the pinned image allowed startup, daemon and port checks, and a synthetic clean scan. Repeat initialization preserved existing databases. A reload reached the 2 GiB memory limit. At the new 3 GiB limit it peaked at 2.13 GiB without hitting the limit, then completed another clean scan.
- A disposable kind cluster mounted a fresh claim and restarted the scanner with the same three database files. Synthetic policy probes verified 33 allowed paths, 33 denied paths and DNS across seven roles. The cluster was removed after the checks.
- Two API replicas shared the Redis request limit across four attempts (400, 400, 429, 429). Both failed readiness within 1.662 seconds during a 60-second database pause and recovered in 0.209 seconds after service resumed. An admitted logout completed during shutdown. Sixteen sequential samples of 62,500 windows with 200 IDs each gave a 3.45 GiB estimate for one million windows before replication and headroom.

These are local checks. Signature freshness, live update delivery, production capacity, deployment and release approval remain unverified.

## Image inventory and release controls

**27 December 2026 · OpenSearch** · [Build and loading instructions](../../infra/kubernetes.md#optional-opensearch)

The routine scan failed on two fixable critical findings in the Kafka client bundled with OpenSearch. Trivy 0.76.2 reproduced both on the unmodified 3.10.0 and 3.10.1 AMD64 images. The local 3.10.1 build replaces the client with the checksum-pinned 4.3.2 jar. The same routine filter found zero fixable critical findings in the patched AMD64 and arm64 images. The existing exception applies only to PostgreSQL.

The Compose build, nine rendered workload tests and an isolated arm64 OpenSearch startup test passed. Authenticated health succeeded and an anonymous request returned HTTP 401. Test doubles verified that either a build failure or a scan finding blocks CI and remaining images are still checked. Publication, a live cluster upgrade and production approval were outside this run.

**21 December 2026 · STD-007 and QAQ-003–005** · [Reproduction](automation.md#image-inventory-and-release-checks) · [Private publication rules](../../infra/kubernetes.md#ci-images)

**The routine infrastructure scan passed. The stricter publication rehearsal correctly refused all eleven images.** Trivy 0.76.2 evaluated the pinned Linux AMD64 images without exceptions for the release check. The inventory contained 430 high and two critical package findings across the images, counting repeated findings separately. These counts describe this scan only.

- Added the optional Mailpit service to scanning. The replacement image had three high findings and zero critical findings, down from 90 high and two critical. Its readiness endpoint and SMTP greeting worked under the chart’s user and capability restrictions in an isolated container.
- Two prior exceptions were unnecessary. The remaining routine exception applies only to the pinned PostgreSQL image. The checked replacement candidate still contained the affected helper. The other critical finding had no listed fix at scan time.
- Five fresh ARM64 builds passed the routine app scan and inventory verification using the local workflow steps. All three API images contained the tested JAR. The speech inventory passed after retrying separately when two local scans contended for the Trivy cache. Missing licence data, bundled components, models and native executables still need review.
- Trivy identified 506 library entries in the API, 521 in speech, 584 in visual and 102 each in member web and admin. Of these, 61, 62, 64, 4 and 4 respectively lacked licence metadata. Counts overlap across images. No signed registry provenance was evaluated.
- Workflow fixture checks covered a failed scanner, changed policy, image substitution, source mismatch, altered build input, modified inventory and replaced record. No registry login, publication or deployment was attempted.

Release acceptance still requires clean scans, independent review, licence reconciliation, verified signatures and provenance, registry digest checks and rollback evidence.

## Workload isolation and runtime credentials

**21 December 2026 · OPS-006 and OPS-007** · [Reproduction](automation.md#workload-isolation) · [Workload rules](../../infra/kubernetes.md#workload-boundaries)

**The isolated cluster admitted all 33 allowed connections and refused all 33 prohibited connections.** Each of the 66 synthetic paths had worked before the policies were applied. The DNS check passed. The local kind cluster used a separate kubeconfig and restricted namespaces. The Kubernetes server accepted 23 application and 22 infrastructure resources in separate dry runs.

- Seven synthetic role pods used the application chart’s security contexts and environment projections. Checks inside the running containers verified non-root users, read-only roots, no effective capabilities, active seccomp, no privilege escalation, absent service-account tokens and the intended credential subsets. Unrelated values in the same source Secrets stayed out of the environments. Only member web received the optional Android App Links fingerprints. A separate built web container returned 404 with no caching when the setting was absent and 200 with one association for a synthetic fingerprint.
- All seven rendered checks passed with Helm 3.19.0 and 4.3.2. They verified both charts, the default configuration, controller and resolver selectors, custom ports, separate app and infrastructure releases, hosted login, private HTTPS, optional search and ClamAV. Invalid settings and administrator fallback were rejected.
- Four local provisioning tests passed on macOS and Linux with synthetic inputs and a command double. A separate client-only dry run used the installed kubectl, with apply intercepted. Eleven infrastructure and twelve runtime keys were generated for the PostgreSQL configuration. No credential value appeared in the create arguments.
- Three offline container checks passed with the pinned Redis, NATS and OpenSearch images. Compose and Helm agreed on the launch commands. Both brokers accepted the configured credentials and refused anonymous clients, including after a NATS configuration reload. The tests checked broker process arguments, Redis persistence and privilege drop, and private in-memory NATS configuration. The OpenSearch probe succeeded without application credentials and the same request without authentication returned 401.

This exercise used synthetic listeners and pod addresses. No application release was deployed. Production acceptance still requires target service and ingress checks, review of shared identities and key access, effective staff authority, signed network rules, encryption at rest and overlapping credential rotation.

## Shared quotas, staff metrics and upload recovery

**21 December 2026 · REL-011, OPS-008, REL-004 and MED-002** · [Two API processes](automation.md#request-quotas-and-operator-access) · [Browser and device cases](automation.md#interrupted-media-batches) · [Operational checks](../../infra/kubernetes.md)

**Both API processes enforced the same allowance while Redis was available.** The loopback fixture used two real accounts, the packaged API, PostgreSQL, Redis, Keycloak, private storage and a separate Envoy route for each API process.

- Login and registration admitted 10 attempts each per address in 60 seconds. The member limits were 30 each for jobs, relationships and consent writes and 120 for Discover. Invalid write bodies stopped at validation. Both replicas refused the next attempts with HTTP 429 and retry guidance. A second member retained an independent allowance. Integration tests also checked the People routes and trusted proxy boundaries.
- Each media write group admitted 20 attempts across both routes. Requests 21 and 22 returned gRPC status 8. Exhausting tickets left confirmation and review available. A real PNG uploaded through the first ticket was confirmed through the second API. Only its owner saw it in the owner list. All groups accepted requests again after 61 seconds.
- Injected Redis errors allowed ten further login attempts **per process**. Reconnection restored the exhausted shared window. A separate clock-controlled test filled 10,000 local keys, refused a new key and reclaimed expired entries. During another run, a 60-second PostgreSQL pause exercised 882 requests. Both replicas became unready within 2.059 seconds and recovered within 0.414 seconds of resumption. Two production web processes passed account isolation, revocation and cache checks.
- Service tests rejected metric reads with the same token after a staff role change or queued deletion. The index, detail and quota filters required active staff access. Quota counters contained only group, store and outcome labels.
- A profile batch used to lose its first confirmation on screen when the next ticket failed. The fixed flow passed desktop Chromium and 390-pixel WebKit in light and dark themes with injected refusals on the second ticket and second confirmation. Two files required exactly two storage PUTs. The same two pending items appeared after reload. Web and mounted mobile tests exercised confirmation replay on Profile, Jobs and Verify. Retry details stay in memory for the current selection.

Local suites passed 471 API tests with no skips, 241 member web, 187 mobile, 52 admin, 68 shared types and 12 media client tests. The offline rebuild matched the tested JAR byte for byte. The quota fixture measures counts and recovery at default settings. It does not measure launch capacity.

Outstanding checks include hosted sign-in, deployed ingress and workload policy, rotation across overlapping deployments, full dashboard and responder exercises, and interrupted uploads on signed Android and iPhone builds.

## Analytics withdrawal and API admission

**21 December 2026 · DAT-005, ANA-001–005, SCR-033, SCR-067, SCR-070, REL-004 and INT-004** · [Reproduction](automation.md#consent-recovery-and-verification) · [Storage inventory](../privacy/copies.csv) · [Recovery rules](mutation-recovery.md)

**An action started without permission stayed unreported after opt-in. Revoking and granting again also discarded pending work.** Tests used the local measurement frame and a simulated mobile bridge. No external analytics destination was enabled.

- Desktop Chromium passed seven cases with disposable services. They covered decline, narrow-screen navigation, a failed decline and retry, damaged storage, private URL and form markers, account replacement with a failed withdrawal in a second tab, and deletion across tabs. The initial 800-pixel headless viewport placed the development indicator over the sign-out icon. The repeat used the 1440-pixel sidebar with an ordinary click. The five signed-out checks also passed on compact WebKit.
- Expo Web passed three Chromium checks. Clearing a saved grant in another tab disabled the test bridge. In light and dark themes, failed writes and removals exposed a retry that persisted refusal through reload at 320 CSS pixels. Simulated iOS and Android stores verified denial on unreadable state, marker recovery and retry. If every store refuses writes and removal, the device can restore an older grant on restart. The current session stays off and warns the member.
- Browser unit tests dropped stale collector handshakes across a login-cookie replacement before the tab signal, preserved same-login renewal and rejected conflicting destinations. A missing timestamp or invalid receipt could not enable collection.
- With the server publisher absent, one positive control reached a stalled receiver. The monitored Spring clients made no other attempts. Failure after notice insertion rolled back the approval. Two concurrent reviews returned 201 and 409 in 16 ms in the full run. Replay returned 409. One decision, verified badge, audit and owner notice remained, with no matching outbox entry. This timing is a local observation. Evidence storage and staff claims were simulated.
- Both fixed-length and chunked job requests accepted 256 KiB of UTF-8 JSON and refused one byte more with 413. A saturated slot returned 503 without creating a job or receipt. Recovery and replay with one key produced a single job, receipt and outbox entry. Requests sharing a member budget received 429 while an unrelated operation and another member still succeeded. Tests checked the retry headers and recovery from pool exhaustion.
- The API passed 438 tests with zero skips. JaCoCo measured 94.04% line and 78.98% branch coverage. Web passed 231 tests, mobile 177, admin 52, shared types 68 and the media client 12. Workspace lint, type checks, the member production build, 147 Python tests and the privacy register passed. The catalogue maps 449 requirements, 683 cases and 26 controls.

Open checks include signed devices, deployed clients, independent outbound observation, vendor erasure, the approved latency and load targets and timed rate-limit recovery. DEC-005 and ANA-006 still require owner approval. These local results do not authorize analytics activation or release.

## Concurrent renewal and logout

**21 December 2026 · SES-006, SES-007, SES-010, ACC-002, ACC-005, INT-004, REL-004, REL-010 and SCR-039** · [Reproduction](automation.md#renewal-and-sign-out-races) · [Session cases](cases/membership.md) · [Recovery rules](mutation-recovery.md)

**Confirmed logout stopped renewal immediately in the disposable realm. An issued access token still worked for about six minutes.** In one Chromium run against the local API, the previous refresh credential returned 401. The last successful bearer read came 355.827 seconds after the logout response. The first 401 came at 360.841 seconds and a second read confirmed denial. Five-second sampling bounds the transition. This observation does not set a launch limit.

- Before the fix, both issuer overlap tests returned 503 because one admission slot covered renewal and logout. With independent slots, logout completed both before and after rotation. The tests discarded its successful response. The original and rotated credentials failed, while a separate login for the same member renewed. A member grant could not renew as staff. Missing, blank, null and malformed inputs stopped before issuer contact.
- A second deletion request paused during the proof lookup. The first request committed, lost its 202 reply and blocked profile reads. The worker retried an interrupted issuer removal, finished the first sweep, respected the 16-minute deadline and cleared the raw subject on the second pass. The delayed request saw the original acceptance whether the session was missing or the issuer unavailable. HTTP and PostgreSQL were real. Issuer failures and the sweep clock were controlled.
- The second tab queued behind the first renewal in desktop Chromium and compact WebKit. Each pair made one real exchange and both tabs recovered the correct profile. Chromium also preserved a fresh login for the same member across a late rotation and required sign-in across tabs and reload after a lost response. The tests injected the initial 401. Staff completed MFA, retried a failed access check and signed out locally with the logout request interrupted. The protected queue stayed hidden through reload. Both actions fit at 320, 390 and 1440 CSS pixels.
- The member and admin production builds, workspace type checks and lint passed. Two production-mode member web processes shared Redis and correctly isolated Discover and People reads after revocation. The hosted renewal tests used real Redis and simulated provider responses, including a stale lease, incomplete rotation and refused connection. Three cases reproduced replay risk after a lease expired. Six regression cases now cover the next read before or after a late, missing or incomplete reply. Each used one exchange and retired the abandoned grant.
- With a disposable database paused for 60 seconds, both packaged API replicas withdrew readiness within 1.638 seconds and recovered in 0.413 seconds. While one logout was pending, another received 503 and invalid refresh input reached validation with 400. The first replica completed logout and drained in 0.764 seconds. These figures describe a local fault rehearsal.
- The full Java suite passed 435 tests with zero skips. JaCoCo measured 94.02% line and 78.98% branch coverage. The member web suite passed 197 tests, admin 52, shared types 66, the media client 12 and mobile 150. Mobile checks used simulated host controls, storage and identity responses. The QA, capacity and media tooling passed 147 Python tests. The catalogue validated 449 requirements, 683 cases and 26 controls. These are design counts.

Keep GAT-002 open. Repeat on signed Android and iPhone builds, deployed replicas and the intended issuer configuration. Obtain a decision on acceptable residual access and verify the chosen limit. Direct password grants and script-readable direct web credentials remain open under SES-005 and SES-013.

## Registration recovery, upload limits and reviewed media

**20 December 2026 · IDN-004, IDN-009, REL-004, MED-006, MED-017, MOD-011 and SCR-042** · [Reproduction](automation.md#api-validation-and-uncertain-actions) · [Recovery by operation](mutation-recovery.md) · [Media cases](cases/trust-operations.md)

The full local API run passed **424 tests with zero skips**. JaCoCo reported 93.91% line and 78.92% branch coverage. An earlier overlapping browser run exhausted local container memory and interrupted PostgreSQL. Running the suites separately restored all seven affected RPC checks.

- Registration faults after issuer creation, profile persistence and the first policy receipt left no partial member or directory entry. A real disposable issuer account could neither sign in as a member nor be claimed by another sign-up. Delayed registration preserved completed setup. The tests also checked a 64-character stored ID and simulated a lost creation reply and failed first grant.
- Two upload requests competed for the last of 16 unconfirmed slots with the winning reply lost. A separate race at 63 unfinished items preserved the shared job and profile limit of 64 and the independent document limit. Overlapping workers could not take the same lease. Revoking a staff role during a scan stopped the next claim, recorded the interruption and left that work available to a second operator.
- TC-MED-017-A used real ClamAV, FFmpeg and object storage. A rotated JPEG and MP4 lost private tags, captions and chapters as applicable. Orientation and video sound survived. A different member received the exact reviewed bytes for the approved public job. Original requests without a signature returned 403. Changing the review copy version blocked listing and approval replay. A staff decision kept the visible address fixture private.
- Replaying a rejection preserved the owner’s reason and one alert. Ambiguous, multiple and out-of-range contact flags produced no owner timestamp. The shared package passed 63 tests. Two mobile panel tests covered remounting, private note exclusion and duplicate appeal prevention using host controls simulated in a browser DOM.
- All four Chromium journeys passed on a fresh stack with retries disabled. After staff preview and approval, profile and job videos played. Rejected videos stayed out of approved galleries. After reload, both owners saw the same advice in history and one alert, without staff notes. Rejection panels fit at 320, 390, 768, 1024 and 1440 CSS pixels. These checks used a silent clip. The two-audio-track selection fixture stayed private because the encoder could not review both tracks.

**Open.** Hosted recovery used a simulated verified email claim. Live email delivery, reconciliation of member ID limits, signed Android and iPhone journeys, cross-replica recovery and the remaining per-operation access checks still require evidence. These tests do not qualify automatic moderation decisions.

## API packaging with cached generated sources

**20 December 2026 · QAQ-005 and STD-007** · [Package checks](automation.md#dependency-and-package-checks) · [TC-QAQ-005-P01](cases/engineering.md)

The tested JAR initially differed from its clean rebuild. Reproducing the build in a temporary directory with generated sources retained but compiled classes set aside dropped `media/media.proto`, `consent_events.proto` and `media_events.proto`. The dependency hashes still matched. Maven now copies these contracts as resources on every build, independently of whether the generator runs.

The corrected package passed all **406 Java tests with zero skips** and both coverage thresholds in one run on disposable services. The database timeouts seen when operating two stacks did not recur. All 147 Python QA, media and capacity tests passed, along with four login budget evaluator checks. The new checks reject missing or altered contracts even if both packages contain the same error.

The tested package, fresh offline builds and the cached rebuild were byte-identical. The local JAR SHA-256 was `f81313796e28e4e0cecfe167450480242f158a84aee669b52c4b9817107d4b5f`. All builds used the same machine and Maven cache. Independent provenance, signed release artifacts, image checks and promotion evidence remain open.

## Staff retries and overlapping media decisions

**20 December 2026 · REL-002, REL-004, INT-002, VER-008 and MOD-010** · [Focused checks](automation.md#api-validation-and-uncertain-actions) · [Recovery by operation](mutation-recovery.md)

- TC-VER-008-B and TC-INT-006-H58 exercised the staff badge PATCH. Two simultaneous deliveries with one key lost both successful replies. The member and audit trail showed one change. Reusing the key after a reversal returned 409 without restoring the badge. Reusing it with a changed flag or a reassigned username also conflicted. Staff removal denied replay. An injected audit failure rolled back both the badge and the command receipt.
- A storage callback changed a support reviewer’s role to admin during document approval. The stale session received 403. The request stayed pending with no approval audit, member badge or notice. A fresh authorised decision succeeded. Removing staff access during a media check also prevented the review. Storage reads ran outside the write transaction.
- TC-REL-004-A and TC-MOD-010-A held PostgreSQL rows until two gRPC calls reached the same write. Duplicate completion and appeal produced one completion event and one human review. Opposing reviewers produced one decision and one owner notice for that decision. The winning reviewer recovered the lost reply. The other reviewer could not adopt it. Removing the winner’s role blocked replay. The fixture used a synthetic scanner outcome and actual disposable object storage.
- The 60 focused unit tests and 26 API integration tests passed. The complete Maven run passed coverage checks with 401 passes and five fixture skips. A separate clean build passed all 44 selected tests with local Keycloak, object storage, ClamAV, OCR and video tools. Matching the reports by class and test name confirmed 406 distinct passes across both runs. The QA, media and capacity suites passed 146 Python tests and four login budget evaluator checks.
- With both fixture stacks running, background database tasks reported connection timeouts. A repeat of the complete standard suite using one stack passed with unchanged assertions and timeouts and no recurrence. These runs do not establish capacity under load.

**Open for GAT-003 and GAT-005.** A new badge command still requires a fresh staff decision. A key protects retries of that action. It does not validate the staff member’s view for a different command. Scoped override authority, justification, additional authentication, live issuer revocation, physical device recovery and the remaining concurrency cases still require evidence.

## Private state across login changes

**20 December 2026 · SES-005, SES-007, SES-013, ADM-002, SCR-039 and REL-004** · [Repeat the checks](automation.md#session-expiry) · [Recovery rules](mutation-recovery.md)

- TC-SES-005-B passed on a production member build with a disposable API, Keycloak realm and database. Two members switched tabs with a city edit and an unsubmitted profile photo, returned through Back and switched again with private reports open. Desktop Chromium at 1440 × 900 and compact WebKit at 360 × 780 passed in light and dark themes. Chromium also checked deletion confirmations at six widths from 320 to 1440 and an accepted deletion followed by a new login.
- Earlier WebKit runs intermittently stalled after Back. The client now signals the verified login after checking the account. Eight additional switch exercises passed on the intermediate build. Extending the deletion journey reproduced a receipt that survived the next login. The fix clears signed-out state on that transition. A later WebKit attempt timed out at the analytics prompt during a local clock jump. The unchanged final suite passed all ten journeys in 37.9 seconds with fresh accounts and retries disabled.
- TC-SES-007-A covered late sign-in and logout replies, transient renewal failure, rejected refresh, mismatched identity and preserving drafts during ordinary renewal. The shared command tests paused journal reads, writes and dispatch across a fresh login by the same member. A dispatched action can still commit. Check its outcome before repeating it.
- Proxy tests covered hosted REST and gRPC-Web markers and origin checks. Isolated Redis tests raced logout and renewal in both orders. Two production web processes checked account separation, revocation and cache headers for Discover and People. Browser registration used the direct password flow. Hosted sessions and issuer responses in the proxy fixtures were synthetic.
- Three Chromium staff journeys passed in 19.4 seconds for protected navigation, sign-in and sign-out, and moderation. Component tests exercised a persisted page, role change, replacement login and delayed evidence. Native host tests exercised entry, pending links, sign-out, renewal and private previews. Offline Android and iPhone JavaScript exports completed with a Metro package export warning for `@noble/hashes/crypto.js`.
- Lint and type checks passed. All 375 client and shared tests passed across member web (149), admin (33), mobile (119), shared types (62) and media client (12). The QA, media and capacity Python suites passed 146 tests. All four login budget evaluator tests passed. TC-UXQ-009-A measured 560,681 decoded bytes on each of five cold loads in Chromium 148.0.7778.96 at 1440 × 900, below the 632,005-byte limit.

**Open for GAT-002 and GAT-005.** Direct password paths still collect credentials and the direct member web cookies remain script-readable. Verify hosted recovery with a live issuer, private-file caches, signed Android and iPhone builds, offline logout, remote revocation timing and the remaining mutation recovery scenarios. A successful hosted logout invalidates the Redis session. Its opaque browser cookie remains until replacement or expiry.

## Recovering a private report from Help

**20 December 2026 · PPL-010, SUP-002 and HLP-004** · [Repeat the checks](automation.md#blocking-and-confidential-reports) · [API cases](cases/contracts.md)

- TC-INT-006-H69 passed on fresh PostgreSQL. Reporters could recover their own references across clients in pages of five, including tied timestamps and a new report between reads. Tests covered a block, expired and altered cursors, reuse by another account, anonymous and staff access, and the shared read limit. Responses carried no subject, reason or note. A receipt means **received** only.
- Member web passed four journeys in 16.5 seconds on desktop Chromium and compact WebKit in both themes. Two strangers registered, one filed a report, blocked the other member, reported by saved ID and recovered references after reload. The other account saw an empty history. Light mode covered older and latest pages and additional subject types.
- Expo Web passed four journeys in 15.5 seconds using Pixel 7 and iPhone 14 browser profiles in both themes. Checks covered on-demand reads, invalid input, cancellation, receipt visibility and reopening. Pixel light also exercised all four subject types and six receipts across two pages. Visual review led to a compact dialog footer fix and scrolling the mobile confirmation into view.
- Two intermediate web repeats failed during registration. One exceeded the original journey timeout. The other coincided with a clock jump and lost database connections while multiple stacks were active. The final run used isolated account contexts, a longer allowance for the multi-account journey, one disposable stack, one worker and zero retries. All eight journeys passed. Raw logs and masked screenshots stay in the private QA workspace.
- Lint and type checks passed along with 335 JavaScript and TypeScript tests and 144 Python tests. The standard Java run passed 396 of 401 with five fixture skips. A separate 52-test integration run passed without skips and covered those five, giving 401 distinct Java passes. The focused 53-test run overlaps this coverage. PostgreSQL passed 21 search fixtures, lease recovery and appeal checks, plus the 25,000-profile exercise. The rebuilt API JAR matched byte for byte.
- TC-UXQ-009-A passed on the production web build `2hsDnBnaciHDeVT3u8F_k` in Chromium 148.0.7778.96 at 1440 × 900. Each of five cold login loads measured 558,250 decoded script bytes against a limit of 632,005.

These local results leave signed Android and iPhone testing, a monitored support route, staff assignment, response deadlines, appeals and closure open. GAT-007 still requires an operational rehearsal.

## Blocking and confidential reporting

**17 December 2026 · PPL-010 and SUP-002** · [Repeat the tests](automation.md#blocking-and-confidential-reports)

- On a fresh local PostgreSQL database, 41 focused tests passed without skips across the API contract, connections, concurrent commands, safety reporting and key rotation. The schema comparison exposed a duplicate receipt type name during development. The corrected comparison retains every prior signature and adds four records and three routes.
- TC-PPL-010-A and TC-SUP-002-A passed the stranger report and block path in desktop Chromium and compact WebKit, each in light and dark themes. Each journey used two disposable accounts, the production web build and a local API. The existing TC-CON-006-A connection, sharing and block lifecycle passed separately in Chromium. All five journeys ran with retries disabled.
- The packaged TLS rehearsal verified restricted grants, deletion, 101 retained reports, rollback after a full page of rewrites, rotation and rejection of the retired key. A submitted reference remains an unverified allegation. No staff handling time or investigation is implied.
- Browser emulation and simulated native controls leave physical Android and iPhone evidence open. Staff case handling, a monitored escalation path, retention approval and launch qualification remain outstanding.

## Private CI and local pushes

**17 December 2026 · [Hook and workflow instructions](automation.md#local-push-validation)**

- TC-QAQ-002-A exercised the installed Git hook with a new branch update supplied on standard input. No objects were sent. The full check took about five minutes on this checkout. Lint, type checks, the frozen install, the Python suites and all 286 client tests passed. Both PostgreSQL contracts passed and the concurrency check retained both edits with 25,000 people and jobs. The tested API package matched its offline rebuild.
- Of 387 Java tests, 382 passed in the standard hook and five needed additional fixtures. All 27 tests in the four affected classes passed with disposable Keycloak, ClamAV, OCR and media tools, covering the five skips. The two totals overlap.
- TC-QAQ-003-A covered Gitleaks, Trivy filesystem checks and ten pinned infrastructure images under the existing severity and exception policy. Semgrep ran 668 applicable rules across 576 files offline and reported no findings. A simulated failing infrastructure scan still attempted every image and failed the job.
- TC-QAQ-004-A covered both Helm charts, the expected pool-budget rejection, workflow lint, an act dry run and simulated registry responses. The actual PR and main comparisons selected all five application images for this change. No images were published. Hosted execution, actual runner savings, all five application image builds and real private registry access remain unverified for these workflow changes.

## List growth, login size and unrated members

**17 December 2026 · Local follow-up to PR 41** · [Repeat these measurements](automation.md#login-size-and-list-growth)

The follow-up passed lint, type checks, 286 client tests with Redis, 387 Java tests with no skips, 118 QA tests, five media tests and four capacity tests. A fresh API package matched its separate offline rebuild byte for byte. Traceability covered 449 BRD IDs, 679 cases and 26 controls. The privacy inventory passed for 728 fields. These are local results for the follow-up branch. The hosted PR checks below cover the earlier package and session changes.

### Login script budget

TC-UXQ-009-A passed on production build `X1k0_lpKhQpYuzvewKmBr`, Chromium 148.0.7778.96, 1440 × 900. Five fresh contexts loaded `http://127.0.0.1:3100/auth/login` with editable sign-in fields. Totals in decoded bytes were 554,670 / 554,670 / 554,670 / 554,670 / 554,670. The median leaves 77,335 bytes below the 632,005-byte limit. All five runs loaded the same initial scripts.

| Script on the member origin | Decoded bytes per run |
|---|---:|
| `/_next/static/chunks/1_sk4-h-a1zz-.js` | 229,053 |
| `/_next/static/chunks/1h3hp8r1m76qy.js` | 34,659 |
| `/_next/static/chunks/1ofrs54v2rg_i.js` | 7,865 |
| `/_next/static/chunks/1zha-vw1d3_gr.js` | 23,996 |
| `/_next/static/chunks/2h5ln4whrj30r.js` | 27,507 |
| `/_next/static/chunks/2rsd0tdq4b4n4.js` | 32,124 |
| `/_next/static/chunks/2yn4ucu49eryq.js` | 19,846 |
| `/_next/static/chunks/2z0ux733bt9ox.js` | 5,600 |
| `/_next/static/chunks/30oz11lzzh9s5.js` | 164,046 |
| `/_next/static/chunks/turbopack-2u1d16houkiyo.js` | 9,974 |

### Discover and worker lists

TC-NFR-007-A passed the local Chromium subset. Twelve runs without retries covered 1440 × 900 and 390 × 844. The same 36 jobs and 36 workers in Pune remained eligible by area as national inventory grew from 100 to 1,000 of each. The fixture uses plumbing, painting and electrical work for 1, 10 and 25 matches. Every expected card appeared once. Across 48 first and repeat searches, the browser observed 64 list requests including continuations and no extra profile, count or media API calls during the measured actions. CORS preflight is excluded.

Each pair below reads **100 → 1,000**. Calls and decoded response bytes were identical at both sizes. Times are medians across two widths and two searches each. Observed duration sums the actions from before each click through visible cards and two animation frames. It includes interaction delays. SQL values come from a separate repeat of the selected plan stages.

| List | Cards | Calls | Bytes | Network ms | Observed ms | SQL stages | Estimated row visits | SQL ms |
|---|---:|---:|---:|---|---|---:|---|---|
| Discover | 1 | 1 | 365 | 19.1 → 13.1 | 65.9 → 64.9 | 5 | 104 → 4 | 1.746 → 1.390 |
| Discover | 10 | 1 | 2,471 | 16.5 → 13.3 | 70.9 → 59.7 | 5 | 131 → 31 | 1.286 → 1.958 |
| Discover | 25 | 2 | 6,251 | 30.5 → 31.3 | 135.8 → 134.5 | 10 | 297 → 93 | 2.221 → 2.452 |
| Workers | 1 | 1 | 237 | 16.4 → 18.9 | 457.8 → 465.1 | 2 | 11 → 9 | 1.309 → 1.547 |
| Workers | 10 | 1 | 1,596 | 17.5 → 12.8 | 459.0 → 458.3 | 2 | 330 → 90 | 1.828 → 2.963 |
| Workers | 25 | 2 | 4,086 | 32.7 → 28.9 | 527.6 → 516.1 | 3 | 2,840 → 255 | 3.105 → 2.650 |

In a separate before-and-after run at 1,000 workers, fetching visible details for 25 matches across two pages visited an estimated 1,096 rows in 4.124 ms. Restricting the visibility check to selected IDs took 180 visits in 0.426 ms. For 1 and 10 matches this step increased from 4 to 6 and 40 to 60 visits. On the smaller fixture PostgreSQL favoured repeated short sequential scans. The larger fixture used indexed lookups. The regression check fails a full directory scan during this step at 1,000 workers.

The 108 read-only plans replay selected repository queries. Scan estimates include filtered rows and rounded loop counts. Discover's 25-match authority stages returned 21 and 5 rows including the lookahead. Worker detail checks returned 25 and 5 including the rechecked continuation. Only 20 then 5 cards were rendered. All plans reported zero shared block reads. Cold caches, complete server query traces, native devices, network profiles and representative capacity remain open.

### Rating evidence

TC-REP-001-A covers the unrated state. The fresh schema rejects unsupported averages and counts. Profile and job tests check null ratings, zero counts, and no transfer of a worker rating to an owner. The local PostgreSQL run passed 21 search fixtures and the People contract. Missing and zero minima keep unrated jobs eligible. A positive minimum excludes them. Web and native unit tests ignore unsupported scores. The positive case for a legitimate published review remains blocked until there is a review source.

## PR 41 browser checks

**17 December 2026 · [PR 41](https://github.com/gidhin1/illamhelp/pull/41)**

All 43 reported checks passed on `61c27db` before merge. The [push](https://github.com/gidhin1/illamhelp/actions/runs/50062318718) and [PR](https://github.com/gidhin1/illamhelp/actions/runs/50062329879) workflows each passed 21 jobs with all five publication steps skipped. [Merge 786af15](https://github.com/gidhin1/illamhelp/commit/786af152c56e60049dec8e085a943369658fd384) has the same Git tree. GitHub blocked the first [main run](https://github.com/gidhin1/illamhelp/actions/runs/50066483189) before allocating runners. All 16 failures cited account payments or a spending limit, with zero executed steps and one dependent job skipped. A single retry encountered the same billing restriction and also executed zero steps.

For TC-SES-005-B, two Chromium journeys passed without retries on an isolated production web build with the real API, Keycloak and disposable member accounts. Changing accounts in a second tab invalidated the first confirmation. Reload cleared the input and left the new account signed in. A separate disposable account received a deletion receipt and signed out. Three component tests covered delayed receipts with the same login, a replacement login and a signed-out browser. These checks replace the synthetic browser routes used in the earlier local run.

## Package checks and session isolation

**17 December 2026 · Local work on `codex/verify-package-inputs` based on [7ad2bb9](https://github.com/gidhin1/illamhelp/commit/7ad2bb9f154a8d923c9130cd77643d602bb8f942)**

These results cover work after PR 40. The hosted runs below apply to the merge and its parents only.

| Check | Observed outcome |
|---|---|
| [TC-QAQ-005-B](../../tests/qa/test_package_inputs.py) | The pinned pnpm resolver rejected 10,079 minutes and seven days minus one millisecond. It accepted seven days. Only the approved minimatch release escaped the age limit. A trust downgrade still failed. A copied frozen workspace rejected manifest, override and patch drift. All three installed patches matched. The registry data was synthetic. |
| [TC-QAQ-005-P01](../../tests/qa/check_api_rebuild.py) and TC-STD-007-A | An incremental build passed tests but failed the clean comparison. The existing compiler output contained stale classes and missing resources despite matching dependency hashes. Maven verification in a fresh source directory passed all 386 tests without skips. The resulting JAR matched a separate offline build byte for byte. The staging command in an isolated Ubuntu container accepted that file and rejected a changed copy. Both builds used the same host and Maven cache. |
| [TC-SES-005-B](../../tests/playwright/web/deletion-session.spec.ts) | With synthetic hosted onboarding sessions, a login change before submit sent no deletion request. A change during the request prevented the old receipt from signing out the new account. A matching receipt signed out once. Reload cleared the input. The hosted proxy rejected missing and mismatched markers before forwarding. Chromium checked widths from 320 to 1440 pixels. Separate light and dark checks showed no horizontal overflow. |
| [TC-SES-007-A](cases/membership.md) | Member and staff clients ignored stale denials. REST and media failures did not broadcast credentials. The isolated Redis test exercised concurrent refresh, marker retention and logout. Native tests checked stale HTTP and RPC errors, replacement login and accepted deletion across a refresh. |
| Browser runs | Five staff Chromium journeys passed with disposable local accounts, including both verification outcomes. A member test mistook the initial navigation for signed-out Home during session restoration. After waiting for the resolved Home heading, three member smoke tests and three deletion scenarios each passed three consecutive times with retries disabled. |
| Other checks | The web and admin production builds, lint, type checking and all 283 client tests passed. After staging, 115 QA, five media and four capacity tests passed. The privacy register checked 728 fields. The design catalogue mapped 679 cases to 449 requirements and 26 controls. |

| Compared input or output | SHA-256 |
|---|---|
| API input manifest | `df1a310c53cd1d195f0bc79028fbb68d01ec19f8d269128eb2d15d2101a267aa` |
| Packaged library manifest | `a761116217482119d139ed37b36e3c35acefa7145aa76b63e1bd7064e78484a5` |
| Fresh verified API and clean rebuild | `476a8cb7a73d98f5d1496f2b578c7271ea00f4cf8709dfad3bdb16efd6cb6f94` |

Keep QAQ-005 and STD-007 open for independent provenance, signing, licence review and promotion controls. SES-013 still needs hosted protection across all sign-in paths, actual device and issuer outage checks, mail recovery and remote revocation timing. These tests do not establish release readiness.

## PR 40 follow-up

**17 December 2026 · [PR 40](https://github.com/gidhin1/illamhelp/pull/40)**

The corrected head `7b67bdb` passed all 43 checks before merging into `main`. The [branch push](https://github.com/gidhin1/illamhelp/actions/runs/50051754754) and [pull request](https://github.com/gidhin1/illamhelp/actions/runs/50051760774) each passed all 21 workflow jobs and skipped the five publication steps.

The [post-merge run](https://github.com/gidhin1/illamhelp/actions/runs/50055650776) on `7ad2bb9` also passed 21 of 21 jobs. All five images were built and scanned. The publication steps were skipped. This resolves the hosted checks mentioned in the earlier entries for PR 40. Independent release approval and staging checks remain open.

The first push exposed an omission in the local fixture check. It inspected the Git index before the new documentation path list was tracked. The test now recognises only that additional file, checks redaction and requires 13 unique, relative route paths. The general restriction on new fixture formats remains in force. Run fixture checks again after staging new files.

Staff review now rejects malformed request IDs, NUL and unpaired surrogates. A partial queue or receipt, including a missing member ID, cannot establish a decision in the portal. After reviewing the two changed OpenAPI constraints, 23 focused Java tests, 22 admin tests and 109 QA tests passed locally. These supersede the local evidence below for the affected checks.

## Recovery, staff decisions and documentation exposure

**17 December 2026 · Local follow-up to `a1fa680` on `codex/reconcile-uncertain-actions` · Synthetic fixtures**

The runnable API SHA-256 was `0ad28118faea94b248a40e6c72c34329a4c55fa9dfddd0c1952ebbb054e07269`. The browser fixture and the full Maven verification produced identical JARs. These are local results. Hosted checks, the external ingress and independent release review remain open.

| Check | Observed outcome |
|---|---|
| [TC-REL-004-A](mutation-recovery.md#local-evidence-by-operation) | Exercised lost success replies for all 36 HTTP operations, five media writes and a separate object PUT. The tests verified the upstream success before withholding the HTTP reply or substituting a gRPC failure. Matching job requests converged on one result. A block invalidated a prior contact decision. A newer unread alert survived the reload after marking earlier alerts read. A duplicate conditional PUT returned 412. Completing the same upload without the lost ETag created one queued job. The RPC decision fixture supplied the scanner verdict. |
| [Authentication](../../api-java/src/test/java/com/illamhelp/api/AuthRecoveryHttpTest.java) | An isolated Keycloak realm handled registration, login, renewal and logout. Fresh authentication recovered the same subject, one profile and two policy receipts. Renewing the logged-out session returned 401. A separate authenticated deletion test checked the single acknowledgement record and denied profile read. Background erasure and partial identity-provider failures need separate evidence. |
| [TC-VER-007-A](../../api-java/src/test/java/com/illamhelp/api/StaffAuditHttpTest.java) | Both pending and under-review API cases rejected omitted, null, blank, padded seven-unit and oversized feedback with 400. The request remained open and no notice was sent. Valid eight-unit and 1,000-unit inputs persisted. A terminal repeat returned 409. The member reloaded the trimmed explanation. The [portal](../../tests/playwright/admin/admin-e2e.spec.ts) disabled rejection for short feedback, enabled it at eight and capped the field at 1,000. Filtering, approval and narrow-screen rejection passed in headless Chromium with retries disabled. |
| [TC-VER-008-B](cases/trust-operations.md) | Concurrent identical badge changes produced one change event. Repeating the setting preserved the update time. Role removal denied the operation. An intervening different decision still requires a fresh read. Dedicated authority, step-up and justification remain open. |
| [TC-QAQ-003-B](../../api-java/src/test/resources/api-documentation-paths.txt) | The JAR contained no Springdoc or Swagger libraries. For every listed path the visitor received 401 and the authenticated member received 404 with NOT_FOUND. No schema, page or redirect appeared. The first extra packaged check timed out during registration while two local stacks overlapped. A clean rerun using the same JAR, disposable PostgreSQL and real Keycloak passed all 26 probes. The [authenticated contract test](interface-shapes.md) still matched the reviewed snapshot. |
| [Packaged replica rehearsal](../../tests/overload/rehearse.py) | Both replicas denied the visitor probes. During a 60-second PostgreSQL pause, 882 health requests took at most 15 ms each and both replicas reported unready within 1.653 seconds. Both recovered within 205 ms after resume. The admitted logout completed during shutdown. This local outage exercise does not establish production capacity. |
| Full workspace | 386 Java tests passed with zero skips. All 261 JavaScript and TypeScript tests, 109 QA tests, five media tests and four capacity tests passed. Lint and type checking passed. The register checked 728 fields. The catalogue mapped 679 cases to 449 requirements and 26 controls. Catalogue counts describe design coverage. |

The HTTP and RPC server tests use synthetic client identities for protected requests. They do not establish physical-device behavior or every combination of simultaneous action, lost response and withdrawn permission. Keep REL-004 open for those combinations and approved load qualification. Keep QAQ-005 open for external ingress checks, supply-chain evidence and enforced promotion controls. The earlier entries below describe the narrower test runs before this follow-up.

## Build action review

**17 December 2026 · Local follow-up to `e1262a3` · STD-007**

GitHub reported Node 20 warnings while running the merged workflow. The local workflow now pins [checkout](https://github.com/actions/checkout/releases/tag/v7.0.1), [setup-java](https://github.com/actions/setup-java/releases/tag/v6.3.0), [setup-node](https://github.com/actions/setup-node/releases/tag/v7.2.0) and [setup-helm](https://github.com/azure/setup-helm/releases/tag/v5.1.0) to reviewed commits. Each release tag resolved to the pinned SHA. The corresponding action manifests declared Node 24 and accepted every supplied input across 13 steps. A parsed workflow comparison confirmed that only action references and the explicit Java problem matcher changed. The publication condition, permissions, test commands and scans are unchanged.

The [pin regression tests](../../tests/qa/test_workflow_pins.py) passed as part of 109 QA tests. Media and capacity suites passed five and four tests respectively. Hosted execution of the revised workflow remains open. The earlier hosted results below apply only to the two merged PRs.

## Interrupted actions and interface checks

**17 December 2026 · Local branch `codex/reconcile-uncertain-actions` based on [5255bca](https://github.com/gidhin1/illamhelp/commit/5255bcaf5855b8df164aabe9fabedc4513206f23) · Synthetic records only**

| Check | Result and limits |
|---|---|
| [REL-004](mutation-recovery.md) | The catalogue requires an entry for each of 36 non-GET HTTP operations and five media writes. Duplicate and missing entries fail validation. The inventory includes remaining risks. The tests below cover selected actions. |
| [INT-004](../../api-java/src/test/java/com/illamhelp/api/config/AdmissionHttpTest.java) | Local admission checks exercised declared and chunked bodies, user limits shared across clients and isolated saturation. They observed 413, 429 and 503, with probes still available. Member, admin and RPC tests suppressed untrusted diagnostics and distinguished failures from empty results. Production load qualification remains open. |
| [INT-005](interface-shapes.md) | Compared 70 generated HTTP shapes and 70 operation bindings against the reviewed snapshot. The descriptor added 22 messages, three enums and 11 procedures. Client checks rejected malformed media replies and unknown enum values. Handwritten business rules still need separate behavioural tests. |
| [Member contracts](../../api-java/src/test/java/com/illamhelp/api/MemberMutationContractHttpTest.java) | Hosted acceptance replay, private search candidates, contact boundaries and duplicate requests passed. Seed 17001226 generated 128 Unicode purpose samples for both request and grant. Two sessions submitted different files. One submission won, the other returned 409. Ignoring the response body and reading status recovered the selected document. Further submissions could not replace it. Withdrawal of policy acceptance blocked further reads. |
| [Staff decisions](../../api-java/src/test/java/com/illamhelp/api/StaffPagingHttpTest.java) | Matching and opposing decisions on pending and under-review requests produced one 201, one 409, one decision audit and one private notification. Reading the queue recovered the winning reviewer and timestamp. Removing staff access blocked further reads and writes. A changed review copy prevented approval. Rejection preserved a pre-existing badge. |
| [Member web](../../tests/playwright/web/full-flow.spec.ts) and [admin](../../tests/playwright/admin/admin-e2e.spec.ts) | Two member and five admin Chromium journeys passed on production builds. A disconnected deletion required an account reload. A disconnected verification required a status read, retained unsent notes and restored the uploaded file. Staff approval and narrow-screen rejection each cleared private previews and required a fresh review after disconnection. Reusing a previous attachment required an explicit choice which reset on refresh. |
| [Expo Web](../../tests/playwright/mobile/mobile-full-flow.spec.ts) | Five Chromium journeys passed for settings, interrupted deletion with sign-out, verification, sharing and stale edits. Browser checks used a fresh isolated realm and no retries. Clock jumps had disrupted an earlier run. The disposable services were restarted after checking host and container time. No device or signed application result is claimed. |
| Full workspace | 363 Java and 261 JavaScript and TypeScript tests passed. All database and scanner fixtures ran. A prior consent race hit the statement timeout. The focused and full reruns passed with the original 409 assertion and unchanged production timeouts. Lint, type checking, production web and admin builds, 106 QA tests, five media tests, four capacity tests, 728 registered fields and 679 cases mapped to 449 BRD identifiers passed their checks. |

The browser disconnections occurred before sending. The HTTP tests deliberately disregarded successful response bodies before reading current state. Neither proves packet loss after commit for every action. Keep REL-004 open for remaining races, revocation during recovery, genuine lost replies and cross-device evidence.

### Merged baseline

- [PR #38](https://github.com/gidhin1/illamhelp/pull/38) passed 43 checks. [Main CI](https://github.com/gidhin1/illamhelp/actions/runs/50020910469) then passed 21 jobs. Publication of all five images was skipped.
- [PR #39](https://github.com/gidhin1/illamhelp/pull/39) addressed the separate [blocked Dependabot update](https://github.com/gidhin1/illamhelp/actions/runs/50020955602) for the SVG selector parser and two additional semver alerts. GitHub marked alerts 170–174 fixed. The final commit passed all 43 checks. Frozen installation and version range checks passed. Android and iOS production exports omitted the optional parser. Dedicated Metro bundles exercised eight selectors on Hermes for each platform and the same cases passed on Node. No exception to the minimum release age was needed. STD-007 still requires release provenance and promotion evidence.

## Shared profile changes and sensitive records

**17 December 2026 · Local branch `codex/protect-shared-profile-edits` · Synthetic records in disposable services**

| Coverage | Evidence |
|---|---|
| [CON-009 and PRF-009](../../api-java/src/test/java/com/illamhelp/api/ProfileSharingHttpTest.java) | Eight HTTP tests covered independent retain, replace and clear operations, unchanged account credentials, conflict handling, unreadable values, review expiry and revoked or replaced grants. The final page alone confirmed the full recipient list. Owner, cursor and changed-field substitution failed. Separate tests exercised expiry at ten minutes, masks, revocation during policy evaluation and account switching. |
| [Web](../../tests/playwright/web/full-flow.spec.ts) and [Expo Web](../../tests/playwright/mobile/mobile-full-flow.spec.ts) | Chromium, Firefox and WebKit each passed three journeys covering two-tab edits, a lost response and the connected pair. Firefox initially exhausted the combined test budget. Separated the offline journey and used Playwright’s multi-step allowance for the multi-save case. All nine passed with retries disabled. Expo Web passed four journeys including shared values, stale saves, shortlist and recent posts. Expo Web does not qualify a signed Android or iPhone build. |
| [DAT-003](../privacy/profile-keys.md) | The packaged Java command rejected invalid TLS trust and a wrong key without changing the restored data. A separately encrypted database dump contained two synthetic members before deletion. Applied the deletion on the isolated restore, rotated the remaining profile, verified the new key and rejected the old key. A damaged 101st row rolled back the earlier batch. Cross-member and cross-field copies failed authentication. |
| [DAT-008](fixture-provenance.md) | Synthetic tests denied unapproved sources, self-review, changed labels and withdrawn descendants after restore. Rechecked the synthetic Pune ranking pilot. The repository reference scan checks selected patterns and inventory. Independent register custody and human review remain required. |
| [DAT-009](../../api-java/src/test/java/com/illamhelp/api/DataQualityHttpTest.java) | Case variants resolved to one identity. Ambiguous Aurangabad required clarification. Trade aliases, UTC to India midnight rollover, data rollback, orphan and duplicate rejection, incorrect coordinates and budget ranges passed. Extra payment data and unauthorised commands had no durable effects. Replay preserved the latest booking state. |
| Database checks | All 18 job search fixtures, lease recovery and appeal checks, People contracts and both concurrent edit orders passed. The disposable sample contained 25,000 users, profiles and restricted jobs each. Both orders preserved the latest handle and locality. These local checks do not establish production throughput. |
| Workspace and QA | 348 Java and 244 JavaScript and TypeScript tests passed without skips. The separate 69-test API run confirmed the updated test labels. 104 QA, five media and four capacity tests passed. Lint, type checking, both production web builds, the Bruno profile request syntax, 728 registered fields and 679 cases across 449 BRD IDs passed. The Bruno collection was parsed only. |
| [Main CI](https://github.com/gidhin1/illamhelp/actions/runs/49808289116) | The preceding merge at `c36bf13` passed 21 jobs. Five image publication steps were skipped. The later PR #38 results above include the hosted recovery check. |

**Release limits.** The 17 December collection preflight correctly blocked collection with 60 open entries. Do not use real user samples. Hosted key custody, transport and storage across all processors, production-equivalent restore and erasure, independent sign-off and physical phone checks remain open. No live database or deployment changed.

## Contact recipients and recent jobs

**16 December 2026 · Local branch `codex/contact-reachability-recent-jobs` · Disposable PostgreSQL 18, storage, identity, messaging and cache services**

| Coverage | Evidence |
|---|---|
| [TC-CON-006-A and TC-PRF-002-A](../../api-java/src/test/java/com/illamhelp/api/DashboardContactHttpTest.java) | An accepted contact remained reachable after 101 newer relationships. Both 101-entry histories with tied timestamps returned every ID exactly once at default and requested sizes 100 and 101. Checked accepted connections, incoming invitations, pending contact requests and effective expiry against the API. A blocked selection returned 409 without a request or notification. |
| [TC-PRF-006-A](cases/membership.md) | Tested each of the four grants separately at the API, including expiry and revocation. Member clients showed alternate phone only when allowed, showed no rating for an unrated member and kept manual stop reasons out of recipient history. Checked 40-character public names, a UUID-shaped username matching a different internal account and rejection of an unmatched internal ID at public profile, gallery and consent surfaces. Direct registration and hosted username limits still differ under IDN-004. |
| [TC-PRF-003-A](../../packages/shared-types/test/recent-jobs.test.ts) | The Pune fixture returned three posts in All, one in Active and two in City match. Covered Malayalam, multi-word cities, missing city, false substring matches, payment stages, cancelled jobs and ties. Checked that the owner can reopen the selected cancelled job by ID while a different account receives 404. |
| [TC-DSC-003-A and TC-DSC-005-A](cases/marketplace.md) | Discover and general search used the same inclusive radius at 1, 10 and 100 km with samples one millimetre inside and outside. Checked missing coordinates and 50 candidates per distance band. For the [common keyword fix](https://github.com/gidhin1/illamhelp/pull/36), the local execution plan read 116 postings to return the same first 100 eligible jobs. Estimated rows across scans fell from 8,840 to 616 on 1,200 jobs. Local timings of 39.3 and 4.8 ms are single observations. |
| [TC-SCR-047-A](../../tests/playwright/admin/staff-audit.ts) and [TC-VER-008-B](../../api-java/src/test/java/com/illamhelp/api/StaffAuditHttpTest.java) | Four staff timeline journeys passed at 1366 and 390 pixels in light and dark themes. They checked the expired grant on the final page, all three 101-entry histories and member changes. The direct badge update returned only the verified flag. A staff account or a member without a profile received no badge and generated no success audit. All six staff audit tests passed. Confirmed member denial, the resolution of a public-name collision, one matching audit and rollback on audit failure. Dedicated staff privileges, step-up and justification remain open. |
| Member journeys | Four journeys each passed in [Chromium, Firefox and WebKit](../../tests/playwright/web/full-flow.spec.ts) and [Expo Web](../../tests/playwright/mobile/mobile-full-flow.spec.ts) with retries off. Checked a changed relationship before submission, permission timestamps, history isolation and account switching. Web used 1440 and 390 pixel widths in the contact journey. Expo Web checked a long public ID at 320 pixels. The four Expo Web journeys passed again after the renewal fix. The [mobile unit test](../../mobile/src/contact-refresh.test.ts) verified that a new session loads accepted contacts during a submission, ignores the older response and resumes normal refresh afterward. |
| Repository checks | The final run passed 332 Java and 224 JavaScript and TypeScript tests with zero skips. It used a fresh database, ephemeral Keycloak, FFmpeg, ClamAV and English and Malayalam OCR. Two local video fixtures timed out during overlapping runs when Docker reported memory pressure. After the browser services stopped, all 15 encoder tests passed with the original 15-second limit on each fixture command. The three PostgreSQL suites passed, including 18 search fixtures, lease recovery, appeals and concurrent People edits. The seven media and capacity tooling checks passed. Workspace lint, type checks, both Next.js production builds, 95 QA tests and the 717-field privacy inventory passed. The traceability matrix covers 449 BRD IDs, 678 case designs and 26 controls. |

The earlier [contact, application and alert change](https://github.com/gidhin1/illamhelp/pull/35) merged as `9307bd1` after all 43 checks passed. The first post-merge run returned a temporary failure during a Discover comparison. The [rerun](https://github.com/gidhin1/illamhelp/actions/runs/49787498472/attempts/2) passed all 21 jobs. The log did not identify the exact database error. [PR #36](https://github.com/gidhin1/illamhelp/pull/36) improved the query plan and merged as `29a157a` after 43 checks passed. The [main test stage](https://github.com/gidhin1/illamhelp/actions/runs/49793613936) passed on the first attempt.

Physical Android and iPhone checks remain open for TC-PRF-003-A, TC-DSC-003-B, TC-LST-005-A and TC-ALT-006-A. Browser results cannot close those device checks. The proposed 90-day inbox visibility period still needs owner approval.

## Application outcomes, contact access and alerts

**16 December 2026 · Local branch `codex/contact-sharing-safety` based on `8135ca4` · Fresh disposable services**

The owner selected **Job cancelled** for active applications when an open post is cancelled. Existing withdrawals and rejections stay final. The [inbox table](../brd/alert-delivery.md) documents 23 published event types and one reserved type. Its 90-day visibility default is proposed for product review. It does not set a deletion schedule.

| Coverage | Local evidence |
|---|---|
| [TC-CON-003-A, TC-CON-007-A, TC-CON-008-A](cases/marketplace.md) | Decline and withdrawal survived retries and stale approvals. [Access checks](../../api-java/src/test/java/com/illamhelp/api/AccessRevocationHttpTest.java) paused policy evaluation during revocation, block, expiry and replacement. Profile and permission reads withheld fields when the original grant was lost. |
| [TC-APP-006-A, TC-APP-007-A](cases/marketplace.md) | Private shortlist and application history reconciled after assignment or open-post cancellation. Each affected applicant received one notice. Losers could neither identify the winner from the notice nor infer the booking state through booking commands. A stale withdrawal refreshed the final outcome. |
| [TC-BKG-008-A, TC-LST-005-A](cases/marketplace.md) | [Member command tests](../../api-java/src/test/java/com/illamhelp/api/MemberCommandHttpTest.java) covered competing assignments, Start against Revoke or Cancel, replacement, past deadline, stale cancellation after completion, retries, opposing invitations and transaction rollback. The SQL rollback removed alerts, application changes and the receipt. Repeating the original command succeeded once. The independent sessions were simulated locally. |
| [TC-ALT-002-A through TC-ALT-006-A](cases/membership.md) | Checked private recipients, connection withdrawal, contact decisions, concurrent verification and moderation outcomes, technical rejection, completion, payment acknowledgements and closure. Read tests covered foreign and expired IDs, malformed input and concurrent updates. Web and Expo Web restored counts after offline retry, remote reads and account changes. |
| Browser checks | Seven [Chromium journeys](../../tests/playwright/web/full-flow.spec.ts), five each on WebKit and Firefox and six [Expo Web journeys](../../tests/playwright/mobile/mobile-full-flow.spec.ts) passed with retries disabled. Corrected duplicate mobile test selectors and an account-switch timing issue. The final alert test explicitly signs out from the loaded inbox before creating another account. The browser runs used the packaged API before the additional post-completion 409 guard, which passed in the final HTTP suite. |
| API and database | The job-only Bruno sequence passed 20 assertions in ten requests. The [point lookup](../../tests/postgres/profile_job_detail.py) used the job primary key on PostgreSQL 18 with 1,000 and 100,000 jobs. Warm medians were 0.0775 ms and 0.0445 ms on these local fixtures. These timings do not predict production capacity. |
| Repository checks | The full suite passed 307 Java tests with four conditional skips, plus 206 JavaScript and TypeScript tests across five packages. The temporary Keycloak identity check passed separately. The two FFmpeg tests and one live ClamAV and OCR check lacked local prerequisites. Production web build, workspace lint and type checks passed. All 95 QA tooling tests passed. The catalogue covers 449 requirement IDs, 678 test designs and 26 controls. The privacy register covers 716 fields. |

PR review added separate checks for a private revocation note, a block during sharing and a replacement alert arriving while the unread total stays constant. All 68 focused Java tests passed on a fresh database. The alert follow-up passed 67 mobile, 43 shared and 8 focused web tests.

The [private readiness project](https://github.com/users/gidhin1/projects/1) tracks review separately. PR checks passed and the change merged in [PR #35](https://github.com/gidhin1/illamhelp/pull/35). Real Android and iPhone runs and approval of the [inbox rules](../brd/alert-delivery.md) remain outstanding. This evidence does not close GAT-004, GAT-005, GAT-006 or GAT-009.

## Private applicant shortlist

**16 December 2026 · Branch `codex/contact-sharing-safety` after `cee6472` · Local fixtures**

The owner chose a private shortlist for [APP-006](../brd/marketplace.md). The applicant still sees “Application submitted”. Adding or removing someone leaves the job open and sends no alert. The checks below cover [TC-APP-006-A](cases/marketplace.md) and the [two command contracts](cases/contracts.md).

| Check | Observed result |
|---|---|
| [Applicant roster](../../api-java/src/test/java/com/illamhelp/api/jobs/ApplicantRosterHttpTest.java) and [job detail](../../api-java/src/test/java/com/illamhelp/api/jobs/JobDetailHttpTest.java) | All 17 tests passed on fresh PostgreSQL. With 101 tied applications, the owner reached both selected workers and a same-size swap invalidated an old filtered cursor. Non-owners could neither filter nor change the list. Own history, detail, duplicate Apply and replay were unchanged. No mark reached the staff timeline. A blocked applicant could be removed but could not be added again. |
| Stale actions | A committed withdrawal won against competing actions. Cancelling an unassigned job cleared marks. A stale rejection or assignment returned 409 without sending an alert. After losing ownership, the former owner could no longer replay the private result. |
| [Member web](../../tests/playwright/web/full-flow.spec.ts) | Chromium, WebKit and Firefox each passed the shortlist case without retries at 1366 × 844 and 390 × 844 in both themes. The owner retried offline, filtered and removed a mark. Two owner tabs attempted stale assignment and rejection after the worker withdrew. The controls cleared and the owner saw the current decision. |
| [Expo Web](../../tests/playwright/mobile/mobile-full-flow.spec.ts) | The mobile journey passed without retries. It checked offline retry, filter changes, a rejected invalid reason, the worker’s history and empty alerts, and dismissal of a stale assignment confirmation. Physical Android and iPhone checks remain open. |
| [Bruno](../../bruno/README.md) | A local job-only run passed 20 assertions across ten requests from Apply through shortlisting, removal, assignment and closing the job. The run stopped before the relationship workflow. |

The repository test command passed 290 Java tests with four conditional skips and 182 JavaScript and TypeScript tests across five packages. The skipped runtime identity check passed separately on a temporary Keycloak realm. Two FFmpeg checks and one live ClamAV and OCR check still require their local tools. The production web build and all 94 QA tooling tests passed. The catalogue maps 449 identifiers to 678 cases and 26 controls. The data register covers 710 fields.

This shortlist run preceded the owner’s decision on cancellation. The later [application and alert checks](#application-outcomes-contact-access-and-alerts) cover that decision.

## Contact requests and access

**16 December 2026 · Branch `codex/contact-sharing-safety` based on `8135ca4` · Disposable local fixtures**

TC-CON-003-A, TC-CON-007-A and TC-CON-008-A covered decline, withdrawal, retry, stale approval and loss of access. The final targeted run passed 31 API tests across consent, admission and revocation on fresh PostgreSQL and isolated storage. An interrupted run exposed a clock mismatch. Both the initial expiry check and the conditional grant now use PostgreSQL time. Blocking or reaching expiry during a lock wait prevented approval. Replay created no duplicate grant or notice.

Chromium passed three member journeys including the contact decision at desktop and phone widths in both themes. WebKit and Firefox each passed two journeys. Expo Web passed two. These runs exercised synthetic accounts, offline recovery and a second session acting on a pending request. They do not establish native device coverage. The original Firefox run was interrupted by host clock jumps. Both journeys passed on the isolated Firefox runner.

## Staff queues and audit history

**16 December 2026 · Branch `codex/staff-review-checks` based on `9781459` · Local build `local-dbbfe33b51a2`**

The first sign-in stopped because the local realm lacked the staff client. The successful run used a separate Keycloak realm with staff MFA, fresh PostgreSQL, isolated Redis and disposable storage. Chromium passed all four [staff cases](cases/screens.md) at 1366 × 844 and 390 × 844 in light and dark themes. The private QA dashboard records 16 passes across four variants with no skips or retries.

| Case | Observed result |
|---|---|
| TC-SCR-041-A | The dashboard showed 108 uploads, 106 pending, one approved and one rejected. The first five IDs matched the queue. Going back offline cleared the preview and showed unavailable counts. Retry and reload restored the summary. All six shortcuts opened the expected areas. |
| TC-SCR-042-A | Reviewers reached upload 106, filtered by status and purpose, changed sort order and checked approval controls for missing and safe previews. The unit suite exercised the 250 ms delay and discarded a stale response. |
| TC-SCR-044-A | Search found a page-two document before and after loading more. Both orders matched all 101 pending IDs. The displayed “Utility bill” label now finds the request under review. API checks matched it to `utility_bill` with the same rows and count. Switching scope cleared the protected preview. |
| TC-SCR-047-A | Staff reached older requests, grants and events, then switched to a 64-character ID and tried a missing member. No prior history remained. Database counts increased by 24 attributed timeline reads and four missing-member events. Review queue totals stayed unchanged. |

All four [staff paging API tests](../../api-java/src/test/java/com/illamhelp/api/StaffPagingHttpTest.java) and 18 admin unit tests passed. These browser checks used synthetic records and submitted no review decisions. Entitlement sign-off, deployment performance and physical-device checks remain separate.

## Personal data and processors

**16 December 2026 · Branch `codex/dat-001-privacy-register` based on `5e03c03` · Source declarations and synthetic fixtures**

The [register](../privacy/README.md) and [reproduction steps](automation.md#personal-data-and-processors) cover the following checks. GAT-001 and GAT-008 remain open.

| Case | Observed locally | Still required |
|---|---|---|
| [TC-DAT-001-A](cases/governance.md) | 708 fields, 32 classes, 113 additional copy and transport records and 26 processing boundaries reconciled. Checks rejected missing, duplicate, orphaned, misclassified sample fields and invalid retention bounds. | Inspect deployed payloads and logs, sign authority and retention decisions and prove disposal, hold and restoration. |
| TC-DAT-006-A | Two mock custodians isolated two tenants. Export reconciled, repeated termination revoked access and deleted the intended records. Forbidden transfers, inconsistent exports and missing receipts failed. | Validate real operators, contracts, onward recipients, locations, recovery copies and provider exit. |
| TC-IND-002-A | Tested the day before and day of each commencement phase. The collection command returned 2 with 60 outstanding items on 16 December 2026. The 13 May 2027 scenario flagged seven additional commencement reviews. | Recheck the proposed launch date, jurisdiction and amendments with counsel. |
| TC-IND-002-B | Removing a channel, owner or drill reference independently blocked documentary readiness. Synthetic assisted rights and breach exercises covered scoped holds, separate clocks, late escalation and an unaffected control. | Test staffed routes, signed procedures, deputies and actual response times using approved test destinations. |

The 60 open checks comprise 31 data-class schedules, 17 unverified boundaries and 12 evidence references. The approval check is intentionally separate from the 94 passing QA framework tests, including 31 register and rehearsal tests. A review dated 16 December was rejected one second before midnight in India and recognized at midnight. Three media and four capacity tests also passed. These results give no automatic operational case credit.

For ANA-005, isolated Chromium and WebKit checks covered an account switch before opt-in and a failed withdrawal write in two tabs. All 56 web tests passed with disposable Redis. When both writing and removing the stored grant fail, this tab stops collecting and warns the user. Other tabs and reloads still require verification under that storage restriction.

## Safe media and staff queues

**15 December 2026 · Branch `codex/media-safety-staff-queues` based on `45579ed` · Synthetic local evidence**

| Case or scope | Observed result | Remaining checks |
|---|---|---|
| [TC-MOD-004-A and TC-MED-017-A](cases/trust-operations.md) | A scanner outage left the item private after retries. Safe recovery unlocked review. The tests denied an unscanned or infected file, wrong checksum, changed source or copy, stale decision, unauthorized document request and missing approval proof. A real PNG became a JPEG. Staff and authorised members retrieved identical reviewed bytes. Cleanup removed a staged but unbound copy. | Lifecycle checks controlled malware responses and used a deterministic video encoder double. Confirm real scanner, storage and both phone clients together in a release environment. Visible identifiers still require staff rejection. |
| [Encoder tests](../../api-java/src/test/java/com/illamhelp/api/media/MediaDerivativeEncoderTest.java) | 15 of 15 passed in an isolated run with FFmpeg 8.0.1. Fixtures included EXIF orientation, GPS and device markers, transparent content, tagged video, audio, silent WebM, chapters, subtitles and malformed or excessive inputs. | This proves file handling for these inputs. Content-policy accuracy requires separate qualification. |
| TC-MOD-011-A and TC-MOD-011-P01 | Checked early technical notice, validation of rejection reasons, owner history with a single reliable video frame time, private verification feedback, and one notice after a repeated decision. Shared presentation tests passed. | Repeat owner reload and notifications on actual Android and iPhone builds and member web. The staff browser suite cancels decisions before submission. |
| [TC-SCR-041-A, TC-SCR-042-A, TC-SCR-044-A and TC-SCR-047-A](cases/screens.md) | Four Chromium runs passed at 1366 × 844 and 390 × 844 in both themes using a local staff session and TOTP. Checked 106 pending uploads, five-item preview, search, purpose and order, 101 requests, safe, rejected and pending document states, and 101 rows per history section. A failed member lookup cleared the previous subject. API tests checked tied timestamps, cross-account, subject and section reuse and revocation. | Direct automated credit is limited to the named TC-SCR-042-A group. A failed dashboard dependency, all support entitlements and production load need independent acceptance. |
| [TC-SCR-042-B](../../api-java/src/test/java/com/illamhelp/api/media/MediaLifecycleIntegrationTest.java) | For 23 queued checks and one induced transient failure, a request for 200 selected 20, processed 19 and reported one error. The next eligible batch finished four. A third selected zero. The 23 outcomes each produced one notice. | Repeat with concurrent scheduled workers in the target deployment. |

The pinned ClamAV image ran with a read-only local signature snapshot on an ARM Mac using AMD64 emulation. The benign small stream and a synthetic 80.15 MiB MP4 returned clean. The MP4 reply took 8.58 seconds after streaming. Zero-filled 99 and 100 MiB stress streams exceeded a 24-second probe deadline. The app allows 15 seconds for the reply and keeps timeouts private. A separate CLI run took 120.24 seconds for 100 MiB. Recheck worst-case latency, current definitions and the upload ceiling on target hardware before closing GAT-006.

The frozen API build passed Maven verification with 268 passes, four environment skips and 89.42% line coverage. Dedicated runs subsequently covered all four skips. The encoder suite passed 15 tests, the live WebP, ClamAV and English and Malayalam OCR suite passed eight, and the disposable realm and restricted storage identity rehearsal passed two. Fresh PostgreSQL contracts, S3 version pinning and range expiry, workspace lint and type checks, 161 Vitest tests, the admin production build and 63 QA framework tests passed. No release gate was signed off.

## Applicant review and analytics

**15 December 2026 · Branch `codex/applicant-paging` based on `364331e` · Local, synthetic data**

The [focused setup](automation.md#applicant-and-telemetry-fixtures) used a fresh PostgreSQL 18.7 database, local Keycloak, the member API, Next.js and Expo Web. Each poster had a separate open job with 101 submissions tied on time. The isolated analytics sink loaded no third-party tag. These results support review of APP-003, ANA-003 and ANA-005. GAT-005, GAT-008 and GAT-013 remain open.

| Scope | Observed result | Evidence still needed |
|---|---|---|
| [TC-APP-003-A](cases/marketplace.md) and [TC-INT-006-H20](cases/contracts.md) | Desktop Chromium and mobile WebKit passed in light and dark. The owner reached 20, 40, 60, 80, 100 and 101 distinct rows. A failed page kept previous rows. Retry worked, opening the last profile made the first profile request, and returning preserved focus and position. Assignment to the last applicant survived reload. The first-visit test now waits for consent controls to mount before signing in. | Signed clients, high fan-in and the separate eligibility decision in APP-008. |
| [Expo applicant review](../../tests/playwright/mobile/applicant-review.spec.ts) | Pixel 7 Chromium and iPhone 14 WebKit emulation passed both themes with the second poster. Retry, lazy profile reads, return and assignment to worker 101 passed. Android and iOS production Hermes bundle exports succeeded. | Actual native interaction, scrolling and device performance. Browser emulation and exports establish no signed-device pass. |
| [Roster API](../../api-java/src/test/java/com/illamhelp/api/jobs/ApplicantRosterHttpTest.java) | Passed scoped continuations, fixed ten-minute expiry, tamper rejection, ownership loss, an overlapping uncommitted Apply and tied or backdated arrivals. In the 10,000-row tie fixture, a deep seek used `idx_job_applications_job_newest` for 21 rows with no sort. | The first page counts the matching roster once. Measure that cost under representative concurrent load before sizing. |
| [TC-ANA-003-A](cases/membership.md) | No optional campaign storage before consent. Browser event fields and frame referrer excluded the synthetic URL and form markers. No external analytics request was observed. Sampled local web, API and Expo logs contained none of the selected markers. Unit checks covered templated routes, unknown events and duplicate or unapproved campaign values. | Repeat against approved destinations, deployed access logs, native SDKs and signed builds. |
| TC-ANA-005-A and TC-ANA-005-B | A to B sign-in, sign-out, cross-tab withdrawal and deletion of a newly registered test account retired the old collectors. After correcting the test’s frame lookup and replacing a wildcard target flagged by Semgrep, two Chromium runs and one WebKit run each passed five checks. [Channel tests](../../web/src/lib/analytics-collector.test.ts) reject unexpected origins, other windows, repeated transfers and retired frames. A connection timeout drops the queue. The live GA4 check was skipped. Unit tests covered unchanged campaign URLs and missing, delayed or rejected mobile resets. | Hosted onboarding and failed logout, physical devices, queue inspection and independent privacy review. |
| Service and client suites | 83 focused Java tests passed. The broader Maven verify run passed 246 tests with two conditional skips and met JaCoCo thresholds. PostgreSQL job search, People search and concurrency checks passed. All 150 workspace tests passed with Redis (51 web, 45 mobile, 39 shared types, eight admin, seven media client). Workspace lint and type checking passed. | The broader count includes focused tests. Runtime-identity and live ClamAV fixtures were absent. No real analytics publisher was enabled. |
| Catalogue | 63 QA framework tests passed. The current matrix has 449 BRD IDs, 674 designs and 26 controls. Named Playwright assertions link to the corresponding cases including both applicant variants. | Test design and local observations do not close release gates. |

## Earlier baseline checks

**15 December 2026 · Local working tree based on 075c6b5 · Pre-production**

This record concerns the [master test plan](../../TEST_PLAN.md), the accompanying shared-client tests and a focused sample of existing automation. The release gates remain open. These results are separate from the evidence required for a particular signed or deployed release.

| Activity | Observed outcome | Limits |
|---|---|---|
| Workspace tests with Node 24 | All 123 Vitest cases across 24 files passed with isolated Redis. Generated token check, workspace type checking, web and admin lint and direct strict checking of the shared test file passed. | Counts by package are 39 web, 8 admin, 32 mobile, 37 shared types and 7 media client. |
| Isolated Redis rerun | The [renewal and logout race](../../web/src/lib/server/session-renewal.test.ts) passed with the CI-pinned temporary Redis on a loopback port. The fixture was stopped. | Also passed within the final full workspace test run. No hosted identity or cross-device claim. |
| Shared client regressions | The nine named cases below are included in the 37 shared-types tests. | Unit-level client logic. No server role or UI claim. |
| Backend sample | Seven Maven suites passed, 38 tests, zero failed, zero skipped. [Selection and command](automation.md#local-deterministic-checks) | Focused offline Maven test goal. No JaCoCo verify, full integration or release claim. |
| Evaluation and capacity tools | Three moderation evaluator tests and four load-driver tests passed. | Tests of the measuring tools. No live load, model accuracy or processing-time claim. |
| Traceability checker | Ten [catalogue tests](../../tests/qa/test_catalogue.py) passed, including negative examples of omitted requirements, mismatched controls, stale test text, missing evidence, duplicate variants and malformed timestamps. | The quality workflow now includes these checks. Only local execution was performed. |
| Design inventory | The matrix maps all 449 source IDs to 673 unique designs, and 26 control rows back to their cases. Current source has 60 active HTTP operations, 11 RPCs and four browser handlers. | Presence and consistency are separate from semantic, security and legal review. |

## Fixture and environment checks

- All 46 [Bruno](../../bruno/README.md) request files parsed. The [private upload fixture](../../tests/playwright/fixtures/SOURCES.md) passed PNG structure, checksum and length checks. Isolated checks compared the manual PUT with the fixture, exercised upload failure and verified the helper's ticket, completion and list calls with test doubles.
- [Playwright](../../tests/playwright/README.md) discovery found 41 web, 14 admin, 12 Expo Web and 183 browser and viewport entries. The 250 entries include project variants. Discovery supplies no browser pass results.
- Both Helm charts passed lint. Compose configuration parsed with missing media credential warnings. Local backend preflight reported three missing settings. See the [configuration checklist](../../infra/README.md#configure-local-services) for `KEYCLOAK_SERVICE_SECRET`, `MEDIA_ACCESS_KEY` and `MEDIA_SECRET_KEY`. Full service and UI journeys remain unverified in this pass.

## Explicit case results

All nine groups below passed in the local [Vitest file](../../packages/shared-types/test/qa-journeys.test.ts). Run `corepack pnpm --filter @illamhelp/shared-types test` to reproduce. The case IDs describe only the local unit-level assertions in [engineering cases](cases/engineering.md).

| Case | Actual result |
|---|---|
| TC-DSC-002-P01 | Unicode, literal punctuation, zero coordinates, cursor, continuation and partial response round-tripped. |
| TC-JOB-007-P01 | Personal requests omitted Discover filters, unknown and zero counts stayed distinct, and withdrawn application retained a null job. |
| TC-LST-003-P01 | Duplicate ID refreshed in place across exactly two opened pages. |
| TC-LST-003-P02 | Cancellation stopped additional reads after the first page. |
| TC-REL-003-P01 | Temporary and renewable failures preserved the command identity. Terminal failures started a new intent. |
| TC-REL-003-P02 | Storage refusal prevented dispatch. Retry succeeded once and the draft was absent from journal writes. |
| TC-CON-004-P01 | Three equivalent timestamps expired at the same instant and revoked display state persisted. |
| TC-ALT-005-P01 | Embedded hints did not override intended routes. Unknown alert produced no action. |
| TC-MOD-011-P01 | Pending and appeal labels never implied publication. |

The local sample comprises 123 distinct JavaScript tests, 38 Java tests and seven evaluation and capacity tool tests, plus ten catalogue tests. The count includes pre-existing tests without direct case IDs. Only the nine explicitly linked rows have a fresh case-level result recorded above. All other new designs await their own evidence.

**Outstanding validation** includes the full CI fixture chain and scans, browser suites, physical phones, spoken accessibility checks, real identity and messaging, held-out ranking and moderation samples, approved load and restoration rehearsals, staffing exercises, independent controls review and approval of operating obligations. No external release, notification, deployment or user-data test was performed.
