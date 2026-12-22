# Terminology and language review

[LNG-003](../brd/languages.md) · [Test cases](../qa/cases/languages.md) · [English inventory](inventory.md)

**Preparation only.** The [glossary](glossary.csv) contains proposed English meanings and synthetic examples. The [locale register](review-roles.csv) defines eleven pairs of roles. All assignments, language approvals and rates remain outstanding. Keep GAT-009 open until qualified people have signed off and the complete launch checks have passed.

## Write for the person taking the action

Use the same meaning in the button, spoken label, confirmation, status, email and help article. A short label can omit details only when the screen explains the consequence before the action.

- Use conversational, respectful language and a natural polite form in the region. Avoid assumptions about gender, caste, age, education or family roles. Prefer familiar service names. Keep native spelling variants and context notes in the restricted locale glossary.
- Name the actor, verb and object. Use “Withdraw application” for the applicant and “Reject application” for the owner. Both end that application permanently. “Job cancelled” describes a different outcome.
- Keep actions and states distinct. The owner reports sending payment and the worker confirms receipt. IllamHelp does not send or guarantee payment. A pending verification request still awaits a decision. Read “Approve verification” and “Reject verification” aloud as separate choices.
- Write complete messages with natural word order and plural forms. State what happened and what to do next. Give icon controls a spoken action, include the visible action in its accessible name and explain errors without relying on colour or position.
- Preserve IllamHelp, member names and handles, identifiers, exact confirmation tokens such as `DELETE`, URLs, codes and placeholder names. Translate surrounding instructions. Reorder named placeholders as needed while preserving each value, currency, sign, unit and deadline. Test mixed-script reading order in Urdu with isolated left-to-right spans. Use synthetic values only.

## Who can approve

The content lead assigns one native-language translator and a different fluent native reviewer per locale. Indian English uses an editor and a second Indian English reviewer. Record each person's identity, qualifications, language, authorised role, scope, training sample, assignment dates and access expiry in the restricted roster. Test applicants on opposite actions, amounts and negation. Remove access at handover. A replacement must independently review outstanding work.

| Scope | Required evidence for each locale |
|---|---|
| Every batch | Human preparer attestation and independent language review in context, including a blind account of the effect of each action |
| Terms, notices, consent, sharing and deletion | Additional India counsel decision on rights and consequences, with language assistance where necessary |
| Safety, verification, moderation, irreversible actions and payment | Additional Trust lead decision on product behaviour and member risk |
| Multiple domains | All applicable approvals from different people. Resolve disagreement before proceeding |

The source owner maps each message to every relevant glossary key. Add missing concepts and specialist rules before review. A critical message without a named specialist requires Trust review by default. Apply the [notice and rights controls](../privacy/language-access.md) independently wherever required. The eleven interface languages alone cannot establish notice coverage.

## Run one batch

1. Product and QA reconcile the English inventory with actual screens. Freeze the intended meaning, role, trigger, surface, risk, protected spans and redacted context for every key in the batch. Keep the current source manifest under their control.
2. The preparer drafts or edits in the restricted catalogue, marks AI assistance and checks each rendered target. An AI suggestion alone is a draft. The preparer must own the final wording. A machine cannot occupy a review role.
3. Give the independent reviewer the target and its context without the expected meaning list. Ask them to identify each actor, action, consequence and exception. Record their ordered glossary keys before comparing with the source. Test negation, payment guarantees, pending decisions, destructive actions, screen readers and visible layout. Escalate ambiguous terms to the source owner.
4. Collect required specialist decisions. Log actor, role, locale, review digest, decision, time, reasons and supporting evidence privately. Hold changes, abstentions, expired assignments, missing evidence and open defects. Any source, risk, context, glossary meaning or target change invalidates affected evidence. Rebuild affected batches, correct each locale and obtain fresh decisions.
5. The custodian checks live assignments, distinct individuals, proof ownership, dates, scope, revocations and actual source and target digests. Compare the union of batches with the full current inventory per locale. Resolve omissions, duplicate keys and conflicting targets. Record human acceptance against the tested build in restricted storage. Reopen affected items on later changes.

Limit each person to their assigned locale and scope. Keep controlled catalogues, rosters, images and decisions outside Git in access-controlled storage with an access log and retention owner. Never send private strings, screenshots or recordings to translation sites or external AI tools. Exclude credentials, real member content, contact data and live links from exports. Remove working copies at the end of the approved review window.

## Check evidence references offline

Run from the repository root. The first command checks the public structure. Set `BATCH` to a private working directory outside the checkout for the next three commands. They print the source digest, the draft review digest and a consistency result respectively. Each step uses the current inputs from the previous step.

```sh
python3 -B scripts/language_review.py
python3 -B scripts/language_review.py --source "$BATCH/source.json"
python3 -B scripts/language_review.py --source "$BATCH/source.json" --draft "$BATCH/draft.json"
python3 -B scripts/language_review.py --source "$BATCH/source.json" --draft "$BATCH/draft.json" --review "$BATCH/review.json"
```

Use UTF-8 JSON objects with unique keys and only these fields. A digest is the 64 lowercase hexadecimal digits of SHA-256 over the exact bytes of the relevant restricted asset bundle. Freeze the bundle with its wording, context, protected values, policy reference and rendered evidence. The tool computes aggregate fingerprints and includes the relevant glossary entries.

| File | Contents |
|---|---|
| `source.json` | Map each stable key such as `booking.owner.sent` to an object with `digest`, `risk` (`standard`, `high` or `critical`) and `terms` (an ordered list of distinct glossary keys such as `["payment_sent"]`). |
| `draft.json` | Set `source` to the printed source digest. Include `locale`, `preparer` (actor alias), `origin` (`human` or `ai-assisted`) and `targets` (each source key mapped to the digest of its prepared asset). |
| `review.json` | Set `digest` to the printed review digest. Include `readback` (each message key mapped to the independent meaning list) and `decisions` (one object per required role, keyed by `preparer`, `reviewer`, `trust` and/or `counsel`). Each object contains `actor`, `decision`, `proof` and the `digest` from that actor's decision record. Only `approve` for the current draft passes. |

Use opaque lowercase actor aliases matching `[a-z][a-z0-9_-]{1,63}` and separate proof references matching `evidence-[a-z0-9-]{6,64}`. Never reuse a proof after a change. A passing check establishes consistent references only. It cannot authenticate a person, detect invented evidence, evaluate translation quality or authorise release.

Run the [synthetic trial](../../tests/qa/test_language_review.py) with `python3 -B -m unittest discover -s tests/qa -p test_language_review.py -v`. It exercises an assisted English edit, changes a payment explanation, checks that stale inputs fail, corrects the target and reconciles new mock evidence. It also challenges reversed decisions and missing reviews. Keep test identities out of the live roster.

## Estimate effort

Use `python3 -B scripts/language_inventory.py --check` for candidate counts. Reconcile extractions and omissions before gathering quotes. Count translatable words in each distinct normalised source string once at its highest risk. Separately budget review time for repeated wording with different meanings, recipients or layouts.

| Work | Estimate separately in INR |
|---|---|
| Writing | Sum words by risk × the agreed rate for the English edit and each of the ten translations |
| Independent review | Sum words by risk × the separate reviewer rate per locale, plus contextual review hours × rate |
| Specialist review | Counsel and Trust hours × each specialist's rate, including dispute resolution |
| Voice support | Approved audio minutes × transcription and review rates per language, plus support staffing hours × rate |
| Assistive testing | Hours per language, device, theme and assistive technology × tester rate, plus retests |
| Maintenance | Changed words × relevant writing and review rates, plus affected specialist, voice, evidence and regression hours × rate |

Record quote date, scope, currency, minimum charges, forecast volume and available reviewer hours privately. Count each hour once. Schedule an observed trial per risk tier before committing to throughput. Missing quotes or unfilled roles remain unknown costs.
