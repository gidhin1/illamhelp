# English source inventory

[LNG-001](../brd/languages.md) · [Screen matrix](../brd/screens.md) · [Review cases](../qa/cases/languages.md) · [Terminology](terminology.md)

**English review is open.** Product owns the reference. QA reconciles the source with the running service and collects redacted evidence. The [baseline](english-baseline.csv) records the current extraction and responsible teams. It catches drift before the final human freeze. It grants no translation or launch approval.

## Reproduce the inventory

From the repository root with the workspace dependencies installed, run the checks below. The [client scanner](../../scripts/language_sources.cjs) uses the web workspace's TypeScript parser without running components or evaluating expressions. The [inventory](../../scripts/language_inventory.py) also reads Java producers, the fresh schema, the app manifest and the screen matrix. No running services, cloud translation or member records are needed.

```sh
python3 -B scripts/language_inventory.py --check
python3 -B -m unittest discover -s tests/qa -p 'test_language_inventory.py' -v
python3 -B scripts/language_inventory.py --export
```

The optional export replaces `reports/qa/private/language-coverage/english-candidates.json` locally. Keep it out of Git and public jobs. Treat it as a restricted working copy. Use the summary for reporting. Store annotations and approvals separately so regenerating the inventory cannot erase them.

| Section | How to review it |
|---|---|
| Screens | Each SCR row has its linked implementation, intended actions and failure or recovery states. Check the route and all nested views. A screen can delegate every label. |
| Messages | The occurrence ID distinguishes repeated strings. Inspect the source line, control or producer, text, protected values, owning role, risk, affected screen IDs and change digest. `capture` is a requested evidence filename. No screenshot exists until observed and recorded. |
| Channels | The [additional register](channels.csv) assigns responsibility for hosted, provider, device, generated and dynamic content. Check the indicated handoffs even when the code contains no static string. |
| Generated inputs | Where local native projects exist, inspect iOS usage descriptions and Android permission names. The Android source scan accepts literal declarations in a bounded manifest without resolving XML. Missing inputs are recorded as null. Confirm the signed builds, OS wording, permission refusals and recovery independently. |

For [shared messages](messages.md), follow the namespace and key back to the English source. The inventory counts the emitted strings once per feature, including separate plural branches. Recheck every consumer when that wording changes. Check owner and worker rows separately for accepted applications and revoked assignments, even when both recipients share an event identifier. Match navigation labels to the sidebar, header, tabs, drawer and legal links separately. Review compact staff labels alongside their full names. A shared message may cover several controls. Preserve the brand, member IDs, route identifiers and saved theme values. Inbox messages belong to SCR-032 and SCR-066. Rejection explanations assembled by the media service also appear outside the inbox.

For hosted profile setup, review the identity and policy wording on [web (SCR-008)](../../web/src/app/auth/onboarding/page.tsx) and [native (SCR-051)](../../mobile/src/screens/MemberOnboardingScreen.tsx). The screen files delegate their labels to `onboarding` and `onboardingRecovery`. Review each shared phrase once against both presentations. Check web loading and reload instructions on the web form, and native validation and policy dismissal on the native form. When a native setup session expires, [the app](../../mobile/App.tsx) closes setup and shows the error on sign-in (SCR-049). The inventory includes these destinations in the change digest. API diagnostics stay excluded. Verify the client wording for each response separately.

For [direct registration](messages.md#direct-registration), check SCR-007 and SCR-050 together. Include the native welcome on SCR-049, the policy modal, spoken labels, the password and ID hints, invalid fields, pending submission and a lost response. Compare both policy controls with the complete agreement sentence. Never capture entered credentials or member details.

## Discover and job review

Follow each job message to its listed screens. The inventory checks every job key and both forms of each count. A new or renamed key needs a screen mapping before the baseline can refresh. The job resources carry critical risk because they include audience choices, final application outcomes, booking actions and payment acknowledgements.

* Compare Discover on web (SCR-013) and native (SCR-057). Check the trade, public area and radius in Recommended against the selected filters. The API supplies structured matching data. Review the client explanations in `jobCommon`. Keep the member’s location text out of the list and the catalogue. Audience codes and booking roles passed directly to the matching helpers are excluded. Their visible and spoken labels remain in scope.
* Check the quick web application (SCR-014 and SCR-074), the application on job details (SCR-019 and SCR-061) and each personal list. Verify that a private shortlist stays visible only to the owner. Check applicant and shortlist totals separately on SCR-020 and SCR-062. Compare withdrawn, rejected and cancelled outcomes as the worker.
* Check posting and recovered confirmations (SCR-016 and SCR-058), each role’s booking controls (SCR-021, SCR-061 and SCR-062), and both payment acknowledgements. Verify owner upload guidance and the permitted viewer’s empty gallery separately, including the shared controls on SCR-071 and SCR-072. Check `jobRecovery` with a draft open. Retrying must never submit the draft.

## Safety and support

Review the [safety queue](../../admin/src/app/safety/page.tsx) and its decision dialog under SCR-075. Check the separate lead and responder wording. A member status describes progress only. Compare the four stages in web and native Help. Staff dispositions and confidential report text must stay out of translations of member receipts.

## Sign-in review

Check each shared key against its actual screens. Separate queue actions, detail instructions, confirmation receipts and private previews. A dashboard label must not be attributed to the evidence viewer simply because both use a media ID. Preserve literal member data, event identifiers and detector names outside the catalogue. Staff and members share field names, but an authenticator prompt belongs only on staff sign-in. A member credential refusal must never mention staff codes. Check provider labels on both registration and sign-in, including Android. Check hosted sign-in, reset and new-password messages on the running issuer. Assign hosted recovery to member web and configured Android. Staff sign-in uses a separate form. Test missing wording independently on each client, including recovery after a delayed reply.

## What to count

* Count translatable words once per distinct English string after collapsing whitespace. Keep case and punctuation. Count an identical string at its highest assigned risk. Exclude detected protected values such as confirmation tokens, placeholders, brand names, URLs and numbers. A template occurrence retains numbered expression slots. Review each slot with the source expression before assigning a meaning. Count each distinct template once at its highest risk.
* Source risk is a conservative starting point. Critical covers identity, safety, consent, legal obligations, irreversible outcomes, staff actions and money. High covers functional decisions and recovery. Standard covers routine explanatory and navigation copy. A shared file takes its most consequential use. Review actual risk per occurrence before pricing.
* Exclude protocol matches from translation and totals. Review the mapped client guidance instead. JavaScript helper strings, dynamically assembled phrases, server feedback fragments and untranslated status values require inspection. No automated scan can tell whether a value actually reached the screen. Deduplicate rendered sentences after review. Add approved hosted, mail, generated and offline materials separately before estimating effort.
* Verify [alert delivery](../brd/alert-delivery.md) against each recipient. Include both acceptance messages, both assignment revocation messages, individual and bulk rejections, cancelled jobs and the assembled media reason. `system_announcement` is reserved. Keep member content, staff notes and provider-owned text separate from the IllamHelp catalogue.

## Reconcile and freeze

1. For every SCR row, observe normal, empty, loading, error, retry, permission and expired-session states where applicable. Include dialogs, metadata, alternative labels, navigation, hidden or spoken descriptions and browser returns. Exercise both themes, widths, signed phone builds and assistive output with synthetic data.
2. Resolve each candidate against its actual audience and meaning. Document false positives and missing or split text. Record the final message key, source, role, risk, context, protected values, approved example, affected surfaces and build. Attach redacted screenshot references or an equivalent transcript for spoken, mail or nonvisual content. Check the [notice register](../privacy/language-access.md) before accepting consent wording.
3. Product and QA reconcile the complete set, including channels and omissions. Keep unsigned rows open. Require explicit English approval and a new restricted source digest including evidence before the [independent language review](terminology.md). A missing owner, unresolved wording or missing evidence holds the reference open.
4. Reopen affected entries after changes to content, recipients, formatting, a provider, rendering, policy, prompts or a screen state. Verify the scope in the baseline. For a new file, add its relative path, space-separated SCR IDs, responsible role and risk with provisional values `0` and `pending` in the last two columns. Remove stale rows only after checking replacement coverage.
5. After reviewing the change, run `python3 -B scripts/language_inventory.py --refresh`, review the baseline diff, export again and rerun the checks. The digest covers source path, extracted wording and kind, linked screen definitions, role and risk. Pure line shifts do not invalidate it. Recheck changed dynamic expressions, context and layout manually even with identical text. Refreshing a digest cannot sign off evidence.
