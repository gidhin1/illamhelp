# Shared messages for sign-in and alerts

[Language requirements](../brd/languages.md) · [English reference](inventory.md) · [Independent review](terminology.md) · [Test designs](../qa/cases/languages.md)

**LNG-004 is partial.** The current clients use the English reference. A passing development check allows engineering review. All eleven languages, verified approvals and the full launch matrix are still required. The only existing language catalogue is English. No selector, silent substitution, remote translation or change to consent, identity or authorisation is introduced.

## Where a change belongs

Edit [en-IN.json](../../packages/shared-types/messages/en-IN.json) once. Use complete phrases and named parameters. Import a feature directly from `@illamhelp/shared-types/messages/<feature>`. The generator writes typed TypeScript modules with explicit properties and function arguments. Current clients already render plain strings through MUI, React and React Native Paper. The compiler uses the existing workspace toolchain and the build machine’s plural rules. The pilot adds no translation SDK or network request.

| Namespace | Consumers | Examples |
|---|---|---|
| identity | Member and staff web, native sign-in and selected issuer labels | Sign in, username, password, recovery and provider labels |
| staff | Staff sign-in | Staff account guidance and one-time code entry |
| nativeIdentity | Android and iPhone | Sign-in instructions and missing credential feedback |
| issuer | Hosted login theme | Accessible name for the language menu |
| alertBadge | Member navigation and unread status | Spoken alert counts, count unavailable |
| alerts | Member inbox on web and native | Filters, read actions, destinations, errors and empty results |

A message key describes meaning. Routes, test IDs, OAuth values, provider protocols, status codes and stored event types keep their original representation. The alert body from the server, issuer screens, mail, remaining registration text and other screens still need separate work. Google artwork currently contains English text and needs provider-approved localized assets. Never translate an account name or ID.

## Editing and checks

From the repository root after installing the locked workspace dependencies, use the following commands.

```sh
node scripts/language_messages.mjs --write
node scripts/language_messages.mjs --check
python3 -B scripts/language_inventory.py --check
python3 -B -m unittest discover -s tests/qa -p 'test_*language*.py'
corepack pnpm typecheck
```

1. Review the generated module diff and the [issuer login properties](../../infra/keycloak/themes/illamhelp/login/messages/messages_en.properties). The six properties are candidate inputs. They have not been packaged into a deployed theme. Use the existing identity deployment process when integrating them. Deployment, actual issuer rendering, browser return and transactional mail require independent checks. Do not copy files into a running realm.
2. Reconcile the [inventory](inventory.md) and its change digests before refreshing it. Each generated feature is counted once with individual key and plural context. Keep new inline literals out of the migrated controls. Record evidence for repeated wording in each audience.
3. The existing QA job and local hook run [the message tests](../../tests/qa/test_language_messages.py). They reject stale generated files, unsupported tags, missing or extra keys, missing plural forms, changed named values, unsafe markup and untranslated copies. The long and pseudo-RTL samples are compiled and exercised in temporary storage. They cannot establish layout, font shaping or Urdu quality.
4. Run `node scripts/language_messages.mjs --complete` to check all eleven source catalogues. It must currently fail on missing languages. Never make this pass with empty, copied or automatically generated translations. An actual release also requires current independent approvals for all messages, content outside this pilot and GAT-008, GAT-009 and GAT-010 evidence.

## Contract and safe failure

- The English file is grouped by feature and key. Keep canonical two-space JSON with a final newline. A plural message has a branch for each cardinal category returned by the target language. Use `{count}` for a nonnegative safe integer. Choose the branch using the original number. Format the number separately without changing its value. For English integer counts only, use the singular for one and plural otherwise. This works when the native runtime lacks plural rules. Other languages require their own verified runtime support. Both inbox and navigation reject malformed counts before rendering and allow a retry.
- Additional controlled inputs must bind the exact allowlisted locale, a digest of the parsed English reference and a matching `messages` object. The [compiler](../../scripts/language_messages.mjs) checks these as candidates. Keep drafts and real review evidence in restricted storage. Only reviewed publication material may enter build inputs. The compiler currently emits English delivery files only.
- Use plain text. Do not supply raw HTML, URLs as actions or translated code. Compose interactive links in application components with their own accessible labels. The [formatter](../../packages/shared-types/src/messages/format.ts) inserts values once and isolates mixed-script names. Test in real reading order before enabling RTL.
- Missing imports and keys fail compilation. Missing required source text prevents generation. Invalid counts, missing branches and parameters raise a fixed diagnostic without member input. Never interpret that as a successful transaction, empty count or grant. An incomplete language must remain unavailable. Check the complete selected resource and review record before enabling sensitive operations at deployment. The pilot does not implement live language switching or a runtime policy service.
- Every text, role, policy, audience or layout change requires a fresh assessment. Reopen affected language approvals, exercise negative cases and inspect compiled output. Keep private screenshots, names, tokens and review records out of CI output and Git.
