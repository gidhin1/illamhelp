# Notice, consent and rights language access

**LNG-002 · 22 December 2026 · Proposed scope · First collection on hold**

The privacy lead and India counsel must decide applicability, access methods and signed content before real collection. The operating entity, responsible contacts, first collection date, launch date and approvals remain open under [DEC-001 and DEC-005](../../BUSINESS_REQUIREMENTS.md). The [current text](../../packages/shared-types/src/legal.ts) and [account agreement checks](../../api-java/src/main/java/com/illamhelp/api/auth/PolicyAcceptanceService.java) cannot establish which language or exact purpose a person saw. Use synthetic fixtures only. This design authorises no new processing.

## Which languages

IllamHelp requires eleven launch interfaces. For notices and consent requests, design for English plus [all 22 scheduled languages](https://www.mha.gov.in/MHA1/Par2017/pdfs/par2016-pdfs/rs-270416/33.pdf#page=3). Apply this same proposed choice to the instructions and routes for exercising rights, including people who have never registered. A person can read a Punjabi notice while using an English screen without changing their account. These keys identify language choices for planning. Approve scripts, exact language tags, fonts and accessible formats with readers for each audience, including multiscript languages.

| Scope | Proposed choices |
|---|---|
| Also required across the product | English (en), Hindi (hi), Bengali (bn), Marathi (mr), Telugu (te), Tamil (ta), Gujarati (gu), Urdu (ur), Kannada (kn), Odia (or), Malayalam (ml) |
| Additional notice and rights access | Assamese (as), Bodo (brx), Dogri (doi), Kashmiri (ks), Konkani (kok), Maithili (mai), Manipuri (mni), Nepali (ne), Punjabi (pa), Sanskrit (sa), Santali (sat), Sindhi (sd) |

## Legal review for the intended dates

* [DPDP Act sections 5 and 6](https://www.meity.gov.in/static/uploads/2024/02/Digital-Personal-Data-Protection-Act-2023.pdf#page=5) address the notice and the request for consent separately. Sections 5(3) and 6(3) provide the language choice for each. Give a clear standalone notice before or with the request. Include the responsible contact. Assess earlier consents under section 5(2) if relevant. Document each proposed authority separately, including any specific section 7 use. A general agreement cannot authorise every purpose.
* Consult the [commencement notification](https://www.meity.gov.in/static/uploads/2025/11/c56ceae6c383460ca69577428d36828b.pdf#page=2), [Ministry dates](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2336151&lang=1&reg=3) and [India review calendar](README.md#india-review-calendar). The first phase began on 13 November 2025. Consent Manager registration began its phase on 13 November 2026. Sections 5, 6(3) and 11–14 and rule 3 are scheduled for 13 May 2027. Recheck [dated duties](obligations.csv), amendments and transitional rules on each relevant date, including before the first pilot and release.
* Under the [notified Rules, including rule 3](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf#page=24) and [corrigendum](https://www.meity.gov.in/static/uploads/2025/12/3c7ebbae0e5456f493f486e6845df86b.pdf), itemise data, purpose and service or use enabled. Give direct ways to withdraw, exercise rights and complain to the Board. Check rules 9 and [14](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf#page=30) for contact, identification and grievance response. Decide and publish a response period within the applicable limit, at most 90 days under rule 14. Preserve shorter applicable deadlines.
* Check [SPDI rules 4 and 5](https://upload.indiacode.nic.in/showfile?actid=AC_CEN_45_76_00001_200021_1517807324077&filename=GSR313E_10511%281%29_0.pdf&type=rule#page=3) for current privacy publication and collection duties, including credentials, and review the IT Act section 43A transition. If intermediary duties apply, separately assess [IT Rules 3(1)(a), (b), (c) and (f)](https://www.meity.gov.in/static/uploads/2026/03/0b576f2071694b52e4cd6bb1b6dfab1e.pdf#page=5). Cover rules, the privacy policy, the user agreement and recurring communications in the chosen language. Check the three-month noncompliance notice and annual information requirements independently of DPDP timing.
* Review the [e-commerce rules](https://consumeraffairs.gov.in/public/upload/files/E%20commerce%20rules_1732703966.pdf#page=9) and [amendment from 1 January 2027](https://consumeraffairs.gov.in/public/upload/files/E%20Commerce%20Amendment%20Rules%202026_1789128659.pdf#page=5) if applicable, including affirmative purchase choices, grievance copies and ranking information. Resolve worker, age, identity document, accessibility and state-specific duties with the [India requirements](../brd/governance.md). These classifications and the proposed extension of language access to every rights route need explicit counsel decisions.

## Where access belongs

For each [purpose and collection point](language-purposes.csv), join the class ID to [fields](fields.csv) and [classes](classes.csv), and the listed copies to [copies](copies.csv) and [processors](processors.csv). The owner checks the entire path, including third-party redirects, embedded fields, free text, SDKs and staff handling. The authority column records a proposal. Evidence describes what to obtain. Apply the 23 choices above to every personal purpose across web, Android, iPhone, hosted flows and staff channels. Review actual deployed paths separately.

| Route | Proposed method and timing |
|---|---|
| Direct | At the listed entry point, offer a public, accessible language chooser and reviewed content before the form, permission prompt, redirect or transmission. Include signed-out visitors and locked-out users. Keep an immediate accessible alternative such as a reviewed reading of the same text where required. |
| Inherited | Explain each specific downstream use at its originating collection point. Keep the same public access thereafter. Require explicit scope and authority for each derived use. A new recipient, processor, purpose or data category triggers fresh review before the change. |
| Workforce | Give staff and contributors the relevant choices before intake, including hosted provider use. Restrict case details to authorised staff. Keep test material synthetic. |
| Aggregate | Document proof that these controls contain no linkable data. Reclassify and hold any identifying measurement before use. |

For unavoidable network ingress before a chooser loads, separately justify minimal transport and security processing, restrict logs and publish the route independently. Suppress optional SDKs, tracking and uploads. Assess indirect data such as a bystander in a video, a household address or a named subject of a complaint before accepting it. Minimise or redact, document the authority, arrange any required individual notice without disclosing a reporter, or decline the extra data. A submitter cannot generally consent for others. New uses such as voice threads, action-based recommendations and on-demand translation require their own register review before activation.

## What the person can do

Show both the notice and any consent request in the explicitly chosen language. Keep decline and withdrawal as easy to find as agreement. Separate terms, individual purposes, third-party grants and device permissions. Require an affirmative action only where consent is the basis. Never choose from geography or accept a silent default, machine output or delayed support reply in place of immediate reviewed access.

If any required choice is unavailable, stale, unapproved or inaccessible, hold the affected new collection. When offline, allow cached reading with a freshness warning, suppress optional collection locally and require a fresh check before enabling it. Never replay an offline acceptance. Preserve rights, decline and urgent safety routes, including a published independent contact. Distinguish a pending withdrawal from confirmed downstream completion.

| Route for members and people without accounts | Owner and proof required |
|---|---|
| Inspect the notice, ask for access or request a processing summary | Privacy verifies a public route before sign-in and a signed-in equivalent. Use proportionate proof before disclosing any personal record. Test an unknown requester without exposing account existence. |
| Withdraw one consent or revoke sharing | Privacy and the source owner verify immediate controls, purpose-specific suppression, processor cessation and any independent retention grounds. Prove another purpose stays unchanged. |
| Correct, complete or update a record | The class owner verifies authority, previews affected audiences and checks corrected copies and search results. Prove unrelated recipients learn nothing. |
| Erase data or close an account | Privacy verifies identity, documented holds, deletion and restore suppression. Offer an assisted route without requiring account creation or a working login. |
| Register, change or invoke a nomination | Privacy and counsel verify the nominee, scope and qualifying death or incapacity before disclosing anything. Record refusal and challenge routes. |
| Raise a grievance or escalate | Support and the grievance officer test accessible intake, restricted case tracking, dated response and the applicable path to the Board after internal remedies. Keep safety reporting available independently. |

Apply [sections 11–14](https://www.meity.gov.in/static/uploads/2024/02/Digital-Personal-Data-Protection-Act-2023.pdf#page=9) according to the person's circumstances, processing ground and lawful exceptions. Minimise and protect proof under support and erasure controls. Keep optional consents independent of rights requests.

## Decision record and checks

For every applicable purpose, intake path, document and language, keep a restricted record of applicability and reasons, law and effective date, operator, contact, permitted method, approved source and rendered text digests (SHA-256), script, reviewer evidence, privacy lead, named India counsel signatory, decision, validity dates and next review. Link only redacted references to [controls](controls.csv). Bind any receipt to the actual selection, scope, exact approved documents, action and time. Keep personal records and signed evidence outside this repository.

Reopen review on changed text or rendering, language, collection path, authority, law, operator, recipient, supplier, location, retention, accessibility failure or expiry. Reassess whether fresh consent is needed. Reconcile DEC-001, DEC-005, IND-002, IND-003, DAT-001 and GAT-008 before collecting data. No language or route has been signed off here.

* Run `python3 -B scripts/notice_languages.py` for structural reconciliation with the current register. Read the point and evidence columns manually whenever routes or underlying fields change.
* Run `python3 -B -m unittest discover -s tests/qa -p 'test_notice_languages.py' -v`. TC-LNG-002-A checks scope drift. TC-LNG-002-B uses synthetic approved pairs to exercise Punjabi, missing choices, stale content, purpose boundaries, offline access and refusal. The model assumes trusted reviews and tests no live client.
* TC-LNG-002-C requires the decision record and independent human review. TC-LNG-002-D must confirm real rendered documents, accessible delivery and receipt enforcement on every affected channel before release. The checker cannot establish legal approval, translation quality or runtime enforcement.
