# Local verification record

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
