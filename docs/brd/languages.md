# Language access at launch

[Business requirements](../../BUSINESS_REQUIREMENTS.md) · [Release gates](acceptance.md#release-register) · [Test cases](../qa/cases/languages.md)

**Launch is on hold.** All eleven interface languages must pass on the same release candidate, even for a pilot in one city. The product is currently English-led. An inventory, a translation draft or a successful search in a particular script cannot establish that a person can use the service in that language.

## Required interface languages

Choose a language before sign-in and allow changes later. Do not infer a preference from a person's name or location. The labels below are candidates for native review. Hindi and Marathi need separate wording and review. Urdu needs right-to-left navigation and correct reading order for mixed text, amounts and identifiers.

| Language | Locale | Proposed picker label | Direction |
|---|---|---|---|
| English (India) | `en-IN` | English | Left to right |
| Hindi | `hi-IN` | हिन्दी | Left to right |
| Bengali | `bn-IN` | বাংলা | Left to right |
| Marathi | `mr-IN` | मराठी | Left to right |
| Telugu | `te-IN` | తెలుగు | Left to right |
| Tamil | `ta-IN` | தமிழ் | Left to right |
| Gujarati | `gu-IN` | ગુજરાતી | Left to right |
| Urdu | `ur-IN` | اردو | Right to left |
| Kannada | `kn-IN` | ಕನ್ನಡ | Left to right |
| Odia | `or-IN` | ଓଡ଼ିଆ | Left to right |
| Malayalam | `ml-IN` | മലയാളം | Left to right |

## Requirements and evidence

| ID | State | Requirement | Acceptance |
|---|---|---|---|
| LNG-001 | Partial | Inventory every language surface and establish an English reference for all eleven languages. Product and QA own scope, context and change control. | Reconcile the [source inventory](../language/inventory.md) with all 74 [screen requirements](screens.md), hosted and generated content, errors and [alert recipients](alert-delivery.md). Account for every state and every critical message. Collect redacted screenshots and human sign-off before freezing the reference. An inventory alone leaves GAT-009 open. |
| LNG-002 | Decision | Offer immediately accessible, reviewed notices and consent requests independently of the interface language. Privacy and India counsel must decide scope before collection. | Review the [notice and rights register](../privacy/language-access.md) against DEC-001, DEC-005, IND-002 and IND-003 for each purpose and collection point. Test the separate 23-language design target, including access for people without an account. Hold GAT-008 until applicability, delivery and evidence are approved. |
| LNG-003 | Partial | Govern terminology, independent language review and reapproval when meaning or source changes. The content lead owns staffing, training and review capacity. | Apply the [terminology workflow](../language/terminology.md) to an English edit and each translation. Demonstrate correction and reapproval by distinct qualified people. Require specialist approval for consequential terms. Roles and synthetic trials leave actual staffing and language sign-off outstanding under GAT-009. |
| LNG-004 | Partial | Shared client engineering owns typed message keys by feature, named values and locale-specific plurals. Keep identifiers and formatters separate. The [pilot](../language/messages.md) covers direct member registration, member sign-in, staff sign-in and access checks, session recovery, hosted password reset, hosted member profile setup, member and staff navigation, staff review and audit tools, Discover, personal job lists, job details, applications, bookings, alerts and account deletion. Preserve route destinations, theme values and account identifiers across languages. Verify sign-in, registration, setup and deletion instructions before showing controls and again before sending a request. Keep sign-out available when sign-in instructions fail. Reject late replies to discarded sign-ins even after the text is restored. Bind setup to the current account and the Terms and Privacy Policy the member can read. On missing or changed wording, remove the action and require a fresh confirmation after recovery. | Under GAT-010, check source changes, keys, placeholders, safe text and required plural forms during the build. Verify that Compose and Helm install the same read-only login theme and compare rendered sign-in and password recovery controls with the shared wording. Show the same instructions for known and unknown accounts. Prove that released client bundles and issuer resources match approved content. Missing required wording must block sensitive actions without exposing private values. |

### What must be covered

- **Product and operations.** Include member and staff web at desktop and mobile widths, Android, iPhone, identity and recovery, permission prompts, help, mail, support and privacy. Exercise labels for assistive technology, metadata, documents, alerts, errors, empty states, retries and overlays. Record platform and provider ownership and check the real handoff separately. Verify every enabled capability in each language.
- **Source control.** Separate IllamHelp wording, member content and third-party text. Record owner, surface, audience, context, risk, protected terms, screenshot reference and change trigger for each message. Count distinct source words and templates by risk before estimating costs. Keep private material out of exports and translation sites. A source, rendering, policy or audience change reopens the affected checks.
- **Notices and rights.** English plus the 22 Eighth Schedule languages is a design target pending legal review. Record the intended release date, applicability, signatory, authoritative source, approved method, language, purpose and document digest. A language switch grants no permission. Missing or stale required material must stop affected collection. Machine output, an unrelated language and a support callback cannot substitute for the required notice. Preserve access to withdrawal, grievance, nomination, correction and deletion.
- **Human review.** Assign a native translator or English editor and a separate reviewer for each language. Include counsel or trust review for legal, consent, safety and payment meaning. Budget writing, independent review, notice coverage, voice support, assistive testing and maintenance separately. Unreviewed automated drafts count as unfinished work.
- **Member content.** At launch readers must be able to request a translation of permitted member text. The reader chooses whether to use it. Qualify all 110 directed pairs across the eleven languages. Preserve the original and its access rules. Never translate in the background or replace evidence. If discussions are activated, only approved, accessible voice transcripts may be translated. Do not synthesise speech.

For LNG-004, [job screens](../language/messages.md#discover-and-job-details) must preserve search order, access, visibility and role boundaries across languages. Translate structured match reasons on the client. Identify each invalid post field and keep the draft. An applicant must never learn their private shortlist status. Block a job submission if required wording changes after the form opens. Require fresh confirmation after recovery.

For LNG-004, express complete messages without joining translated fragments. For staff work, keep case identifiers, member notes and evidence separate from instructions. Bind every preview and receipt to the record under review. If review wording is missing or changed, remove exposed evidence and unsent notes, stop new decisions and keep reload and sign-out available. Do not revive discarded decisions when text returns. Whole alert and queue counts must use the selected language’s digits and plural form even when the device lacks native formatting support. Invalid arguments or an unsupported language must never silently become English or zero. Treat interpolated values as data. Keep interactive elements and links under application control. Give reviewers one private file per language containing the generated client text, formatting rules and matching issuer labels. Detect changes to the reviewed source, translation or generated output before reuse. Review must leave active client and issuer resources unchanged. Compare packaged resources to the English reference and current reviews from LNG-001 and LNG-003. Compare English, expanded text and right-to-left samples on member and staff forms. Keep input labels, errors, policy links and actions readable without clipping. Verify the intended reading direction, focus and access to the next action. A fallback or a synthetic sample earns no language approval.

Apply [UXQ-010](service-quality.md) to the initial eleven under GAT-009. GAT-015 governs later expansion. A missing language, unavailable support, unsafe disclosure, misleading decision, inaccessible action or untested translation direction blocks launch. Discussion, recommendation and automated publication features retain separate activation decisions.
