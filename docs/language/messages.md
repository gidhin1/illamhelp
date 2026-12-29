# Shared messages for accounts, navigation, staff tools and alerts

[Language requirements](../brd/languages.md) · [English reference](inventory.md) · [Independent review](terminology.md) · [Test designs](../qa/cases/languages.md)

**LNG-004 is partial.** The current clients use the English reference. A passing development check allows engineering review. All eleven languages, verified approvals and the full launch matrix are still required. The only existing language catalogue is English. No selector, silent substitution, remote translation or change to consent, identity or authorisation is introduced.

## Where a change belongs

Edit [en-IN.json](../../packages/shared-types/messages/en-IN.json) once. Use complete phrases and named parameters. Import a feature directly from `@illamhelp/shared-types/messages/<feature>`. The generator writes typed TypeScript modules with explicit properties and function arguments. Current clients already render plain strings through MUI, React and React Native Paper. The compiler uses the existing workspace toolchain and the build machine’s plural rules. The pilot adds no translation SDK or network request.

| Namespace | Consumers | Examples |
|---|---|---|
| identity | Member and staff web, native sign-in and selected issuer labels | Sign in, username, password, recovery, identity confirmation and provider labels |
| identityRecovery | Member and staff web | Reload and sign out when shared sign-in instructions are unavailable |
| staff | Staff web | Staff account, authenticator code, role check and access recovery |
| staffRecovery | Staff web | Reload and sign out after a staff wording failure |
| nativeIdentity | Android and iPhone | Sign-in, session restoration and hosted sign-in feedback |
| nativeIdentityRecovery | Android and iPhone | Retry a blocked sign-in or recover from an app startup error |
| nativeWelcome | Android and iPhone | Signed-out welcome, privacy summary and spoken labels for registration help |
| registration | Member web, Android and iPhone | Direct account creation fields, member ID and password rules, policies and errors |
| registrationRecovery | Member web, Android and iPhone | Independent instructions for leaving and reopening a blocked registration |
| issuer | Hosted login and password recovery | Language menu, reset instructions, neutral mail response, password confirmation and invalid links |
| onboarding | Hosted member profile setup on web, Android and iPhone | Public profile fields, policy links, acceptance, progress and errors |
| onboardingRecovery | Member web, Android and iPhone | Recovery when setup text cannot be checked, sign-out and account deletion access |
| navigation | Member web, Android and iPhone | Tab labels, drawer links, personal list titles, theme choices, spoken actions and links between help and policy pages |
| staffNavigation | Staff web | Admin title, full and compact destinations, role labels, help links and skip link |
| staffDashboard | Staff web | Dashboard summary, queue totals and recovery actions |
| staffModeration | Staff web | Upload filters, screening evidence, appeals and decisions |
| staffVerification | Staff web | Request status, private previews and document decisions |
| staffAudit | Staff web | Member lookup, sharing history, activity and paging |
| staffTools | Staff web | Filters, confirmation, status feedback, previews and missing pages |
| staffToolsRecovery | Staff web | Independent reload and sign-out instructions |
| jobCommon | Member web and phones | Job status, visibility, match reasons, worker outcomes, reports and safe errors |
| jobLists | Member web and phones | Discover, personal lists, posting fields, limits and recovery |
| jobDetails | Member web and phones | Job details, shortlist, applicant totals, assignment, job uploads and decisions |
| jobBooking | Member web and phones | Booking progress, payment acknowledgements, cancellation and revocation |
| jobNative | Android and iPhone | Mobile controls, job details and job attachment feedback |
| jobRecovery | Member web and phones | Independent reload and retry instructions for jobs |
| alertBadge | Member navigation and unread status | Spoken alert counts, count unavailable |
| alerts | Member inbox on web and native | Filters, read actions, destinations, errors and empty results |
| deletion | Member web, Android and iPhone | Effects, confirmation, cancellation and request status |
| deletionRecovery | Member web, Android and iPhone | Separate instructions when the deletion wording cannot be verified |

A message key describes meaning. Routes, test IDs, OAuth values, provider protocols, status codes and stored event types keep their original representation. The alert body from the server, issuer screens, mail, policy documents and other screens still need separate work. Google artwork currently contains English text and needs provider-approved localized assets. Never translate an account name or ID.

## Editing and checks

From the repository root after installing the locked workspace dependencies, use the following commands.

```sh
node scripts/language_messages.mjs --write
node scripts/language_messages.mjs --check
python3 -B scripts/language_inventory.py --check
python3 -B -m unittest discover -s tests/qa -p 'test_*language*.py'
corepack pnpm typecheck
```

1. Review the generated module diff and the [issuer login properties](../../charts/illamhelp-local-infra/files/keycloak/themes/illamhelp/login/messages/messages_en.properties). The compiler generates 23 English properties and the theme parent. Every issuer key must map to a property. The compiler rejects missing keys, placeholders and unmapped entries, and doubles ASCII apostrophes for MessageFormat. Compose and Helm mount these files from one chart directory. Both provisioning paths select the IllamHelp login theme for the application realm. See [identity setup](../IDENTITY.md#hosted-login-wording) and [local verification](../qa/automation.md#language-readiness).
2. Reconcile the [inventory](inventory.md) and its change digests before refreshing it. Each generated feature is counted once with individual key and plural context. Keep new inline literals out of the migrated controls. Record evidence for repeated wording in each audience.
3. The existing QA job and local hook run [the message tests](../../tests/qa/test_language_messages.py). They reject stale generated files, unsupported tags, missing or extra keys, missing plural forms, changed named values, unsafe markup, pseudo-localisation markers and untranslated copies. They also check symlinked invocations and deliberately corrupt temporary delivery files to verify a failed exit without printing the faulty text. The long and pseudo-RTL samples are compiled and exercised in temporary storage. They cannot establish layout, font shaping or Urdu quality.
4. Run `node scripts/language_messages.mjs --complete` to check all eleven source catalogues. It must currently fail on missing languages. Never make this pass with empty, copied or automatically generated translations. An actual release also requires current independent approvals for all messages, content outside this pilot and GAT-008, GAT-009 and GAT-010 evidence.

## Hosted recovery wording

Web and configured Android open the same issuer form. Keep the request, inbox guidance and password change distinct. Offer **Back to sign in** before the request. Use **Continue** for the shared submit button, which also appears outside recovery. The response must never echo a username or email or confirm account membership.

Check the [local reset rehearsal](../qa/automation.md#hosted-password-recovery) separately from delivery of translated mail. The issuer still owns the email body, link generation, validation and expiry. A successful resource build cannot prove which text a realm override displays. Check each enabled realm and keep missing or stale wording out of releases.

## Navigation wording

The shared route registry owns order, placement, IDs, icons and destinations. Translate the display label and spoken action in context. For example, the Jobs tab stays selected while the drawer shows Posted by me and the header shows My Jobs. Use the full staff link name even when the bottom bar shows a shorter label. Keep the independent staff sign-out instructions usable if access wording fails validation.

Theme controls display System, Dark and Light. Their saved values remain `system`, `dark` and `light`. On native screens the spoken names include “theme”. Test right-to-left drawer placement, swipe direction and text alignment separately. Changing a help or policy link label does not change the document or its consent receipt.

## Staff review and audit

Translate instructions, known states and actions. Keep server filter values, opaque IDs, detector names, member notes and audit evidence intact. Isolate inserted text from the surrounding reading direction. Date and decimal displays use the staff catalogue locale. Keep unknown values separate from verified outcomes. A missing date must never appear as the current time. Use only recognised response codes and safe local recovery text for errors.

The [staff workspace](../../admin/src/components/session/RequireAdminSession.tsx) checks five feature groups before showing private work and again on clicks and submissions, including dialogs. A mismatch replaces the workspace with separate recovery instructions and discards previews and unsent decisions. This cannot undo a request already sent. Reopen the queue and check the current receipt before trying again. The comparison detects a change within the loaded build. It cannot prove that an internally consistent build matches external approval.

## Discover and job details

[Discover](../../api-java/src/main/java/com/illamhelp/api/jobs/DiscoverRanking.java) returns a structured `reason` for a ranked card. The optional `match` is one of `exact`, `keywords`, `similar`, `trade`, `related` and `posting_date`. An `area` is the public location label. The `radiusKm` value is the selected filter in kilometres. Neither exposes a street address, a precise distance, preferences or coordinates. A card can have just an area or radius. Keep posting time in `createdAt`. Default Newest cards need no explanation.

The [shared labels](../../packages/shared-types/src/job-copy.ts) keep the shortlist private. Workers see the submitted outcome until an application changes. Distinguish rejection, withdrawal and job cancellation. Format applicant totals separately from the number displayed. A missing total cannot establish an empty roster. Treat member titles, locations, notes and file names as data. Isolate values in translated sentences.

[Web](../../web/src/components/session/RequireJobMessages.tsx) checks four shared job groups. [Phones](../../mobile/src/RequireJobMessages.tsx) also check mobile actions. A missing key or changed formatter blocks job controls. Check again before dispatching a job command or requesting a job upload ticket. Show independent recovery wording, discard stale forms and require fresh input. A reload must never submit a saved decision. For a command that already reached the service, keep the existing receipt and refresh checks.

Use the same field limits on web and phones. Keep the private location distinct from the optional public area. Address prompts distinguish a job-specific grant from profile contact sharing. Preserve the worker, job and withdrawal conditions. Never include a private address in a translated message template. Retain invalid drafts for correction. Generic safety dialogs, shared media players and reusable profile components still require their own checks.

## Form layout checks

Run `bash scripts/check-language-layouts.sh` from a committed checkout with a warm pnpm store, Chromium and WebKit installed. Keep ports 3411 and 3412 free. Next.js needs access to its configured fonts during the builds. The [runner](../../scripts/check-language-layouts.sh) starts fresh loopback servers in temporary copies of the commit. It ignores working changes and local environment files. It never writes generated samples into the checkout or issuer theme.

The control uses the ordinary English build. The second build expands each phrase, including long unbroken sequences. The third adds right-to-left text and changes the document language and direction in the temporary builds. These are stress samples. They cannot establish Urdu translation quality or approve any language.

Review the navigation and empty-form captures under `reports/qa/private/language-layouts/`. Look for text cut off inside inputs and buttons, including when the page itself fits. Compare the member and staff error states with the heading, form and next action. On phones, inspect the rendered labels at each scroll position in addition to measuring the control bounds.

## Compare reviewed materials

After checking the source, run `node scripts/language_messages.mjs --fingerprint` from the reviewed checkout. Store its SHA-256 value with the restricted review record. On the candidate checkout run `node scripts/language_messages.mjs --expect "$REVIEWED_DIGEST"`, using the value independently retrieved from that record. Do not generate the expected value from the candidate.

The digest covers the ordered file paths, parsed canonical source catalogues, formatter text, generated modules, issuer properties and the parent theme selection. Both commands validate the sources and compare the checked-in outputs before returning a result. A changed source with matching regenerated files can pass `--check` and still fail `--expect`. A match demonstrates equality to the supplied reference. It cannot establish who reviewed it, whether approvals are still valid, or what was shipped. Check signed bundles, deployed issuer resources and all eleven languages separately.

## Inspect one language privately

Use a controlled workstation. Restrict access to the named reviewers for that language. Keep drafts, review files, fingerprints and decisions out of Git and CI. Never use member data or paste a translation into command arguments. The review commands check the current delivery files first and leave them unchanged.

1. Run `node scripts/language_messages.mjs --review en-IN`. It reads the checked-in English reference. The only successful output is the SHA-256 of the exact UTF-8 review file, including its final newline.
2. Open `reports/qa/private/language-coverage/bundles/en-IN-<digest>.json` locally. The `source` field identifies the parsed English reference. Use that value in a restricted candidate with exactly `locale`, `source` and `messages`. Use canonical two-space UTF-8 JSON with a final newline. The source value differs from the digest of the entire review file.
3. For another locale, provide its candidate on standard input. Close the stream after the final newline. The tool waits for all bytes before validating the file. For example, run `node scripts/language_messages.mjs --review hi-IN < "$PRIVATE_CATALOGUE"`. Use the returned digest to locate `hi-IN-<digest>.json` in the same private directory. The compiler checks the language tag and English reference, then uses the candidate for every message.
4. Compare the generated text in `files` with the intended meaning and the [review context](terminology.md). Each entry contains the exact text for a client module, the shared formatter, the parent theme selection or the matching issuer properties. The `target` field identifies the candidate messages. Keep the review file and a separately recorded file digest under the custodian's control. Treat all file contents as data and never run supplied code.
5. To check the retained file against the current inputs, use the previously recorded digest. Run `node scripts/language_messages.mjs --verify-review hi-IN "$REVIEW_DIGEST" < "$PRIVATE_CATALOGUE"` or `node scripts/language_messages.mjs --verify-review en-IN "$REVIEW_DIGEST"` for English. Any byte change requires investigation. Repeating an export preserves identical evidence and refuses to replace a damaged file. Verification never creates evidence. Remove working copies under the agreed retention policy.

These files let reviewers inspect generated wording before packaging. They confer no language approval and cannot prove what a deployed client or issuer renders. Continue the [independent review](terminology.md) and test the actual packages separately.

## Sign-in and recovery

The [member form](../../web/src/app/auth/login/LoginForm.tsx), [staff form](../../admin/src/app/auth/login/page.tsx) and [native entry](../../mobile/App.tsx) check the packaged instructions before displaying sign-in controls and before sending credentials. Each client can show recovery guidance without reading the failed resource. Web checks also cover the hosted password, reset and provider links, including provider links on registration. The direct web registration form checks its own instructions separately.

On web, reload the page after a wording failure. On a phone, wait until the outstanding attempt ends and choose Try again. Start with empty drafts and no accepted registration terms. Restoring a resource must never resume a discarded attempt. Keep sign-out available to an existing account. A language error does not grant staff access.

[Sign-in failures](../../packages/shared-types/src/sign-in.ts) use the status and an allowed error code. Missing fields identify the input. A refused credential exchange gives a single message without identifying which credential failed. Handle throttling, incomplete registration, lost staff access, expiry and uncertain renewal separately. Keep service details out of the message, including on the native startup error screen.

Check the staff code as text. Accept exactly six ASCII digits, including leading zeros. Reject whitespace, other digit sets and extra characters before sending. Never truncate a pasted code. Clear the submitted password and code. Before storing an MFA grant, compare the returned identity with the confirmed subject and operator identifiers. Require a current staff role and remaining lifetime. Discard the candidate if the instructions fail during the check. Preserve any earlier verified login when a replacement fails.

## Direct registration

The [member web form](../../web/src/app/(mui)/auth/register/RegisterForm.tsx) and [native form](../../mobile/src/screens/AuthScreen.tsx) check the same packaged instructions before showing registration and before sending it. If a phrase is missing or changed, the form closes. The recovery module offers reload or sign-in. Restoring the instructions requires a fresh confirmation. Each policy has a separate control so opening the document cannot check the box. Opening a policy leaves the draft intact. Switching forms on mobile clears the password and invalidates the previous submit action. Leaving registration also clears acceptance. Direct and hosted forms use the same [Paper agreement](../../mobile/src/PolicyAgreement.tsx) on the phones. Its [Expo Web control](../../mobile/src/PolicyAgreement.web.tsx) exposes the equivalent checked state and label.

[Field checks](../../packages/shared-types/src/registration.ts) return message keys. Review the stated ID and password limits against the [service contract](../../api-java/src/main/java/com/illamhelp/api/auth/AuthController.java). Preserve the character ranges A–Z, a–z and 0–9 in translations. Both entry paths accept 3–64 characters. Keep the same limit in onboarding hints, validation, recovery and test fixtures. The server remains responsible for validation and recording acceptance.

After an accepted registration, show the instruction to check the inbox, open the verification link and sign in. A correct password before verification can request another link. Distinguish a successful send, a wait before retrying and a delivery failure. Do not promise access, display an email address or offer setup or deletion while the email remains unverified.

Check a duplicate ID separately from an interrupted registration. When the issuer may have created the account, direct the member to try signing in and to contact support if needed. Never insert response text, contact details, credentials or session identifiers into these messages.

Before activating a direct login, [compare the issued and confirmed identities](../../packages/shared-types/src/member-session.ts). If confirmation fails after registration, the account could already exist. Clear the password and agreement. Offer the sign-in check without implying that the member must register again. Keep the optional analytics choice below the web form so both policies remain accessible.

## Hosted profile setup

The [member web form](../../web/src/app/auth/onboarding/page.tsx) and [native setup screen](../../mobile/src/screens/MemberOnboardingScreen.tsx) use the same complete messages. Keep both policy links, the acknowledgement and the finish action distinct. Compare all setup messages with the check in the separately generated recovery module before displaying the form and before sending it. If the wording changes, discard acceptance and stop submission. A member with a verified email can still leave the session or review account deletion.

Check the Terms and Privacy identifiers returned by the service against the policies available on the client. A mismatch blocks completion. Retrying requires current instructions and an explicit choice. In each language, have a reviewer follow both links and verify the meaning of the checkbox, the public username hint, validation errors and the sign-out and recovery paths. Apply the same independent package checks as for deletion.

## Account deletion

The [web page](../../web/src/app/(mui)/delete-account/page.tsx) and [native card](../../mobile/src/AccountDeletionCard.tsx) require every packaged deletion phrase to match the expected English text. The compiler keeps the literal confirmation word `DELETE` intact and generates a separate check in [deletionRecovery](../../packages/shared-types/src/messages/deletionRecovery.ts). Both clients validate before rendering and immediately before a request. A missing or changed value removes the controls. Restoring the resource requires a new review and confirmation. No user text is needed to diagnose the failure.

This comparison detects missing values and mismatched resources within the tested build. A wholly stale bundle containing its own matching check still needs independent release verification against the approved resource digest. A build check cannot grant language or legal approval. Keep TC-LNG-004-D open.

## Whole alert counts

All eleven engineering profiles use the [shared formatter](../../packages/shared-types/src/messages/format.ts) to select a cardinal category and display an ungrouped, nonnegative safe integer. Only the English catalogue is available to members. Numeric conventions are checked against [Unicode cardinal rules](https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html) and the build runtime. Product and language reviewers still need to confirm usage in context.

| Locale tags | Counts selecting `one` | Digits |
|---|---|---|
| `en-IN`, `te-IN`, `ta-IN`, `or-IN`, `ml-IN` | 1 | Latin |
| `hi-IN`, `gu-IN`, `kn-IN` | 0 and 1 | Latin |
| `bn-IN` | 0 and 1 | Bengali |
| `mr-IN` | 1 | Devanagari |
| `ur-IN` | 1 | Extended Arabic-Indic |

All other valid counts select `other`. Do not reuse this logic for decimal quantities, ordinals, prices, dates, phone numbers or IDs. An unsupported tag or invalid argument stops formatting. Dynamic names retain joiners inside a name and are isolated from the surrounding text. Reject malformed Unicode, line breaks, invisible names and extra arguments without printing their values.

The compiler compares source and translation after normalising compatibility characters, whitespace, case and invisible formatting for comparison only. This catches disguised copies of English. It keeps the author’s spelling in accepted resources. The comparison cannot judge meaning.

## Contract and safe failure

- The English file is grouped by feature and key. Keep canonical two-space JSON with a final newline. A plural message has a branch for each cardinal category returned by the target language. Use `{count}` for a nonnegative safe integer. In queue summaries, `{shown}` is a second nonnegative safe integer. It never selects the plural form. Choose the branch using the original number. Format the number separately without changing its value. The formatter uses the same integer rules on the web and on devices that lack plural or number formatting APIs. Both inbox and navigation reject malformed counts before rendering and allow a retry.
- Additional controlled inputs must bind the exact allowlisted locale, a digest of the parsed English reference and a matching `messages` object. The [compiler](../../scripts/language_messages.mjs) checks these as candidates. Keep drafts and real review evidence in restricted storage. Only reviewed publication material may enter build inputs. The compiler currently emits English delivery files only. The envelope accepts exactly `locale`, `source` and `messages`. Preserve the spelling and occurrence count of `IllamHelp`, `Google`, `Facebook` and the standalone confirmation command `DELETE` when reordering a sentence.
- Use plain text. Do not supply raw HTML, URLs as actions or translated code. Compose interactive links in application components with their own accessible labels. The [formatter](../../packages/shared-types/src/messages/format.ts) inserts values once and isolates mixed-script names. Test in real reading order before enabling RTL.
- Missing imports and keys fail compilation. Missing required source text prevents generation. Invalid counts, missing branches and parameters raise a fixed diagnostic without member input. Never interpret that as a successful transaction, empty count or grant. An incomplete language must remain unavailable. Check the complete selected resource and review record before enabling sensitive operations at deployment. The pilot does not implement live language switching or a runtime policy service.
- Every text, role, policy, audience or layout change requires a fresh assessment. Reopen affected language approvals, exercise negative cases and inspect compiled output. Keep private screenshots, names, tokens and review records out of CI output and Git.
