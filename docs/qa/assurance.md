# Requirements and standards assurance

[Master plan](../../TEST_PLAN.md) · [BRD control sources](../brd/governance.md) · [Control-to-case matrix](standards.csv) · [Requirement-to-case matrix](traceability.csv)

## Interpreting a trace

The two CSVs are complementary. Filter the requirement matrix by ID, gate, design stage or control. Follow the recorded source lines at the same checkout. A case’s primary requirement comes from its ID. References in its setup or procedure describe dependencies and do not add matrix rows. The reverse matrix groups each of the 11 standards requirements and 15 Indian operating requirements by exact linked case, requirement and primary gate. The BRD supplies the primary references. Every control has a dedicated test and may have many supporting tests. A tag identifies the control family informed by that test. It is **not** evidence of conformity to every clause of its source. The matrices do not certify the product.

For example, filter by MED-012 for the blocked-assignee gap. Follow the case into the job-media and policy rules. Also execute TC-INT-011-R06, TC-UAT-008-A and TC-UAT-012-A. Confirm DEC-004 with the policy owner. Keep the resulting access proof for GAT-004 and GAT-006. Do not accept a blocked-profile result as proof of blocked-job behavior.

## Test-process references

Use the ISO/IEC/IEEE 29119 series as organization guidance. The following mappings identify test work products. An independent assessor must agree the specific control list and scope for any formal assurance claim.

| Reference | Application | Evidence and challenge |
|---|---|---|
| [29119-1 general concepts](https://www.iso.org/standard/81291.html) | Distinguish objective, test basis, case, variant, result, incident and completion. | TC-STD-001-A and TC-QAQ-001-P01. Trace one requirement from source to observed behavior and one defect back. |
| [29119-2 test processes](https://www.iso.org/standard/79428.html) | Plan by risk, select stages, monitor, adapt, suspend and conclude. | TC-GAT-009-A through TC-GAT-012-A, execution register, checkpoint decisions, stop and resume evidence. |
| [29119-3 test documentation](https://www.iso.org/standard/79429.html) | Plan, cases, data, environments, results, anomalies and completion report. | TC-STD-001-A, TC-QAQ-009-A and the [execution templates](execution.md). Reject an incomplete result or ambiguous build. |
| [29119-4 test techniques](https://www.iso.org/standard/79430.html) | Equivalence classes, boundaries, state transitions, decision tables, combinations and structure-based checks. | TC-JOB-001-A, TC-CON-004-P01, TC-BKG-007-B, TC-QAQ-002-B and the [state and authorization tables](fixtures.md). Exercise one failing alternative per branch. |

## Standards and control owners

| BRD references | What to verify and who reviews | Proof beyond the case result |
|---|---|---|
| STD-001 | QA lead checks requirement quality, stakeholder acceptance and the ISO quality model. | Complete implemented, partial, proposed and excluded scope. Assess functionality, performance, interoperability, interaction, reliability, security, maintainability, flexibility and safety. Include task success, support and unintended harm. |
| STD-002, IND-014 | Accessibility lead maps every applicable WCAG 2.2 A and AA criterion to web and admin. Assess equivalent native outcomes and Indian applicability with counsel. | Per criterion record screen, state, device, expected behavior, manual result, tool output, unresolved defect and retest. Include media alternatives, keyboard, focus visibility, contrast, error recovery and accessible authentication. An automated scan alone cannot establish conformance. |
| STD-003–005 | Security and identity leads map the approved ASVS scope, API risk categories, mobile MASVS controls, OAuth, native browser practice and NIST authenticator rules. | Record exact control IDs from the approved editions, boundary, evidence of positive and denied behavior, classification, assessor and independent retest. Include exception and recovery paths. Never grant access from badge status, page state or a cursor. |
| STD-006–007 | Security, privacy and release owner assess information management, privacy, incident management, secure development and provenance. | Risk register, access and restoration sample, dependency and license inventory, build proof, exception evidence, exact distributed digest and removal of unacceptable findings. |
| STD-008 | Product, trust and data science independently assess ranking and detector safety. | Locked labels, representative languages, eligibility, error rates and bounds, disagreement, disabled-path behavior, model identity, monitoring and rollback authority. |
| STD-009–010 | Store owner checks current policies and actual submitting accounts. | Dated policy and console evidence, current SDK and device requirements, app identities, association checks, data disclosures, reporting, account deletion and distribution or rejection outcome. |
| STD-011 | Experience lead checks field performance separately from lab timing and JavaScript size. | Segmented percentiles, valid samples, consent-safe collection, actual build and devices. Lacking representative data remains an open field evidence requirement. |
| IND-001–004 | Counsel and privacy determine operator duties, effective dates, notice, rights, ages and evidence. | Dated applicability register, processor and data flow inventory, correction and erasure rehearsal. |
| IND-005–009 | Grievance, security, privacy and marketplace owners validate covered complaints, incidents, disclosures, ranking and consumer protection. | Different clocks tracked independently with authoritative start, receipt, escalation, delivery and completion. Exercise only sandbox contacts. |
| IND-010–013 and IND-015 | Counsel, finance, labour specialist, safety and licence owners assess booking and worker model, identity evidence, child safety and rights of use. | Scenario-by-trade sign-off before real transactions even for direct settlement, minimum necessary evidence, authorized referral process and review of all software and content rights. |

For every authority record scope, edition and effective date at the release decision. Use the BRD's linked [government and technical references](../brd/governance.md) as starting points. Recheck time-sensitive dates, notices, amendments and account-specific rules with responsible professionals. Reconcile a conflict in the requirements and impacted cases before accepting a change. The [control review sheet](templates/control-review.csv) records individual clauses, evidence and approved exclusions. Add a row per applicable clause, including the reason and reviewer for exclusions.

## Internal policy and plan crosswalk

| Basis | Trace and assertion |
|---|---|
| [Pre-production rules](../../AGENTS.md), [project rules](../PROJECT_RULES.md), [project boundaries](../PROJECT_SCOPE.md), [architecture](../ARCHITECTURE.md) | QAQ-001–005 and INT-001–014. One current unnumbered service contract, source-controlled fresh install, integration boundaries, audit and release rules. |
| [Contact policy](../PII_CONSENT_POLICY.md), [media policy](../MEDIA_MODERATION_POLICY.md) | CON, PPL, MED, MOD, VER, DAT and SAF families. Exercise purpose, expiry, blocking, exceptional access and private evidence independently. MED-012 and VER-008 are explicit open risks. |
| [Product](../../PRODUCT.md), [design](../../DESIGN.md), [UI standard](../UI_STANDARD.md), [tokens](../../packages/ui-tokens/README.md) and [web primitives](../../packages/ui-web/README.md) | All SCR and UXQ cases. Compare compact and desktop spacing, component role, focus, type, both palettes, text scaling, reduced motion, navigation, masking, confirmation and understandable next steps. |
| [Identity and recovery](../IDENTITY.md), [mobile setup](../../mobile/README.md), [web](../../web/README.md), [staff](../../admin/README.md) | IDN, SES, ACC, ADM, QAQ-007–008. Distinguish configured and unconfigured providers, signatures, real callbacks, email, iPhone eligibility and account exit. |
| [Scaling and local evidence](../SCALING.md) and [outstanding checks](../SCALING.md#open-qualification-work) | P01–02 → NFR and BUS. P03–05 → JOB, APP and LST. P06–10 → DSC, PPL, LST and SCR. P11–13 → REL, SES, CON, ADM and INT. P14–17 → NFR, OPS, MED and ACC. P18–19 → QAQ-010–011 and DEC-010. |
| [Search and moderation](../SEARCH_MODERATION.md), [event delivery](../PROTOBUF_INTERNAL_EVENTS.md) | DSC-010–013, MOD-001–017, REL-005–008 and INT-007–009. Isolate relevance, policy precision, technical safety and replay correctness. |
| [API behavior](../../api-java/README.md), [Bruno](../../bruno/README.md), [UI automation](../../tests/playwright/README.md), [UI authoring rules](../../tests/playwright/AGENTS.md) | Service tests use explicit fixtures. System browser tests remain UI-driven. Verify the actual selected collection tags, generated prerequisites, conditional skips and secret handling. |
| [Provisioning](../../infra/README.md), [database](../../infra/db/README.md), [local deployment](../../infra/kubernetes.md), [CI](../../.github/workflows/ci.yml) | OPS, REL and QAQ. Test the intended environment with its actual images, worker isolation, credential scopes, scans, monitoring, limits, failure recovery and rollback. |

No case can resolve a conflict by silently copying current behavior. File the discrepancy against the affected requirement and test any proposed change with the controlling role present.
