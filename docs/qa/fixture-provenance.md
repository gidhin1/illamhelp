# Evaluation fixtures and withdrawal rehearsal

[DAT-008](../brd/governance.md#information-lifecycle) · [Test data](fixtures.md) · [Privacy register](../privacy/README.md) · [Executable checks](../../tests/qa/test_fixture_provenance.py)

**Use synthetic inputs while collection is on hold.** Never use production identity documents, support attachments, private account exports or raw captures as fixtures or training material. Keep the data, labels, manifests, reviewer identities and withdrawal history in restricted storage outside the checkout and CI artifacts. The [browser media inventory](../../tests/playwright/fixtures/SOURCES.md) documents existing non-member examples for engineering checks. Those examples do not authorize evaluation or training.

## Admit a labelled split

1. Freeze the cases and reserve the holdout before tuning. Keep each recording, subject or query family and its variants on one side of the split. Check rights, allowed purpose, collection authority, de-identification, access, retention and erasure scope privately. Reject uncertain sources. An independent custodian must resolve the evidence references and verify the bytes against their hashes.
2. Prepare a private JSON manifest. Use one entry per moderation observation `id`, Discover `case` or general search judgement `id`. Use aliases of 2–64 lowercase letters, digits, underscores or hyphens starting with a letter. Each `sha256` covers the actual source or derivative bytes. Include every frame, clip, transcript, label, variant and feature retained separately. A label inside the evaluation file is already covered by its fingerprint. The sample below uses illustrative hashes only.
3. Run the appropriate evaluator with `--manifest "$MANIFEST" --digest`. It prints only the fingerprint binding the parsed data, labels and manifest. This step grants no approval. Collect two independent blind judgements, adjudicate disagreements and repeat the digest step on the final inputs.
4. The custodian records the final fingerprint, two distinct reviewer aliases outside preparation and an opaque evidence reference in the **live** register. Keep it read-only for evaluators, independently controlled and outside the restoration set. Verify its origin, freshness, reviewer identities and signed evidence before each use. The local tool checks references and content consistency. It cannot authenticate the file, people, rights or real-world erasure.
5. Replace `--digest` with `--register "$LIVE_REGISTER"` to evaluate. Stop on any intake error. A changed label, split, purpose or source requires fresh review. Keep the resulting report restricted. Only synthetic or explicitly approved de-identified evaluation is eligible. The latter also requires all current documentary collection checks to pass.

Example manifest for one synthetic video

```json
{
  "purpose": "moderation",
  "prepared_by": "mock-lab",
  "sources": [{
    "id": "clip-a",
    "split": "holdout",
    "origin": "synthetic",
    "provenance": "evidence-sandbox",
    "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "derivatives": [{"kind": "frame", "sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}]
  }]
}
```

The restricted register has two arrays. Each `reviews` entry has `digest` (the exact lowercase SHA-256), `reviewers` (aliases) and `approval` (an `evidence-` reference). The `withdrawn` array holds all excluded source, derivative and evaluation fingerprints. A withdrawal takes precedence over an approval. An empty or outdated copy must never replace the current register.

| Evaluator | Intake |
|---|---|
| [Moderation](../SEARCH_MODERATION.md#detector-qualification) | Use `moderation`. All runs require lineage and independent approval. A synthetic observation prevents overall qualification even when the statistical calculation passes. |
| [General search](../SEARCH_MODERATION.md#search-pilot) | Use `job-search`. Only the exact authored pilot regenerated with its deployment UUIDs can run without review. External cases need approval before any benchmark request. |
| [Discover](../SCALING.md) | Use `discover`. Only the fixed pilot inputs and authored grades can run without review. Supply the same flags for custom inputs, including blind exports. A completed sheet needs a new digest and approval covering the captured run, pool and grades. Edit only the grade column. |

Use `origin` equal to `synthetic` or `deidentified`. Pilot results and synthetic exercises cannot authorize a production change. Keep the general [QA run manifest](templates/fixture-manifest.csv) separate.

## Withdraw and check a restore

Freeze processing. Immediately deny the source hashes and affected report digests in the independent register. Prepare a protected JSON array of source hashes. Collect the original and derived manifests across calibration, holdout, exports, re-use and retained snapshots. With a new private output path, run

```sh
python3 -B scripts/fixture_provenance.py --withdraw "$REQUEST" "$MANIFEST_DIR"/*.json --output "$SCOPE"
```

The tool follows both parent and child links, including a frame reused under another name. It refuses unknown sources. It writes a proposed restricted list and never removes files. The custodian must merge all affected hashes into the live exclusions, preserving earlier entries. Quarantine affected reports, remove eligible copies and verify downstream deletion or a documented hold. Check missing manifests and unrecorded copies separately. Record the scope, date, independent verifier, evidence reference and unresolved exceptions.

Keep a restore isolated. Reconcile with current exclusions, repeat the trace and rerun intake against the **live** register before release. A single match invalidates the entire split. Remove withdrawn families, rebuild, obtain independent review and rerun. Do not silently shrink an evaluation denominator or reuse an old report.

## Check evidence before sharing

Run `python3 -B -m unittest discover -s tests/qa -p 'test_*.py'` and `python3 -B -m unittest discover -s tests/media -p 'test_*.py'`. Checks cover tracked test artifacts, known media digests, common contact and credential patterns in manual results, blocked intake, a mock withdrawal and restored reuse. Check source changes, traces and screenshots by hand for names, addresses, faces, IDs, metadata and unsupported encodings. Keep private evidence behind opaque references. A passing pattern check cannot establish de-identification.
