## Pre-production project rules

IllamHelp has not launched. Maintain one current product and data contract across the API, member web, admin, Android and iPhone. Apply each change to every affected surface, test, fixture and document in the same change. Replace superseded implementations directly. Do not introduce parallel app versions, legacy endpoints, compatibility fallbacks, version selectors or old-client rollout paths.

Define database changes in the fresh-install schema. Development data is disposable for schema design. Do not write upgrade migrations, historical backfills or dual-read/dual-write paths to preserve old development data. Use the existing provisioning and deployment process to test a fresh database. This rule does not authorize deleting an existing database.

Use unnumbered first-party HTTP and RPC paths, event contracts and UI labels. Toolchain identifiers required to build or deploy, dependency pins, object identities and legal consent receipts serve distinct operational purposes.

Only the project owner’s explicit announcement that IllamHelp has launched permits removal of this rule.

## Automatic skill selection

Automatically select only the guidance relevant to the requested task. For analysis, review or recommendations alone, stay read-only. Do not edit files, generate artifacts, update the graph or start workflows that write changes.

Resolve conflicts in descending priority. Protect security, privacy, correctness and data integrity first, then IllamHelp’s product and architecture rules, required behavior and test coverage, design standards and accessibility, individual skill recommendations, and finally simplicity and visual polish. All project requirements remain mandatory. If a skill conflicts with them, skip the conflicting workflow.

Read the relevant skill instructions before use. Check availability, invocation restrictions and required resources. Automatic selection does not grant permission to invoke a user-only skill, bypass an approval or expand scope. If a skill is unavailable or requires explicit invocation, use the project guidance below for work that can proceed independently. Report material limitations. Never claim a skill ran or a review occurred unless it did.

If mandatory project requirements cannot be satisfied together, explain the conflict and ask the user to resolve it before proceeding with the affected work. Continue any independent work within scope.

### Development and verification

For every implementation task, with or without skills, follow the applicable stages in order.

1. Use Graphify as described below to identify dependencies. Confirm affected callers, platforms, fixtures, documentation and tests against the source.
2. Establish required behavior, edge cases, failure recovery and acceptance tests before implementation. Use the EGM guidance below for complex or sensitive work.
3. For in-scope Unslop work, audit the interface and establish the visual direction. Obtain any required approval before the first visual edit.
4. Implement the change across affected surfaces and add or update tests. Cover relevant success, boundary, invalid input, permission denial, state transition, concurrency and recovery scenarios. Add regression tests for bugs.
5. Before simplifying eligible code with Ponytail, run the relevant tests, including edge cases and regressions. Skip simplification if a passing baseline cannot be established. Rerun the same tests immediately afterward and verify behavioral equivalence. Undo only the simplification if equivalence cannot be confirmed.
6. Verify the final result against the requirements. Run relevant automated checks and regression tests across affected surfaces, repeating checks after simplification or visual changes. Never weaken assertions, reduce coverage or defer known edge cases for brevity. Report failed or skipped checks and remaining risks.

Require independent correctness and security review of sensitive changes after implementation, separate from design review. Use a fresh-context reviewer when available and authorized. If unavailable, perform a self-review, label it clearly and report independent review as outstanding.

Report implementation completion separately from release readiness. Do not declare a change release-ready until all required builds, tests and other mandatory checks have passed and all blocking findings are resolved. Report any failed, skipped or incomplete mandatory checks as release blockers. Sensitive changes also require completed independent review. Self-review cannot satisfy this requirement.

### Elephant-Goldfish Model (EGM)

Select `egm` for major features, architectural changes, shared API or schema redesigns and security-sensitive behavior. These take precedence over `egm-lite`, which fits smaller complex fixes or refactors with uncertain behavior. Skip formal design review for routine, low-risk work.

For read-only documentation consistency or pre-launch reviews, compare documents directly with source and report findings in chat. Use `egm-drift-report` only when the user explicitly requests it and authorizes writing reports, including intermediate files.

For EGM skills with `disable-model-invocation: true`, automatic selection identifies the recommended workflow only. Unless the user explicitly invokes it, follow the ordinary project analysis guidance below and disclose that EGM did not run when its review would be relevant.

In an active workflow, honor phase triggers and human approval gates. A clean review does not approve implementation. Use fresh-context Goldfish reviewers for independent design review. If a required reviewer, tool or resource is missing, pause the affected phase and explain what is missing. Never substitute self-review for a required EGM phase.

Outside an active EGM workflow, assess assumptions, cross-platform effects, data integrity, misuse and failure scenarios directly. Seek independent design review for major or sensitive work before implementation. Disclose any unavailable review and distinguish ordinary project analysis from EGM.

### Ponytail

Apply Ponytail’s simplification principles locally without activating its persistent mode. Reserve mode activation for explicit user requests. Keep requirements, edge-case discovery, security decisions, test planning and final verification outside the simplification pass. Ponytail’s minimal test guidance never determines sufficient coverage.

Reuse existing components and helpers, remove duplication and simplify control flow only when behavior, validation, error handling, accessibility and test coverage are preserved. If equivalence is uncertain, skip the simplification.

Exclude authentication, authorization, contact sharing, identity verification, booking transitions, transactions, concurrency controls, sensitive data handling, payments, financial logic, security-critical validation and failure recovery from automatic simplification. Review these areas directly for correctness and security.

### Unslop

Use `unslop` for requested visual refinement. Limit existing member, admin and mobile screens to polish even if the audit recommends a redesign. Suggest larger changes separately unless explicitly requested. Allow broader exploration for marketing and landing page design within the brief. Skip visual changes on logic-only tasks. When running Unslop, present the audit and direction before editing and wait for approval unless the user has explicitly authorized proceeding without that pause.

Follow `DESIGN.md` and `docs/UI_STANDARD.md`. Preserve shared tokens, established components, accessibility, product terminology and consent language. Verify affected layouts at relevant screen sizes, with translations and supported themes, including dark mode where available. Check loading, empty, error, disabled and other interaction states. Keep equivalent member workflows consistent across web, Android and iPhone while respecting native conventions. Verify native changes on the affected platforms and disclose any unverified states.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, invoke the `skill` tool with `skill: "graphify"` before doing anything else.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Skip Graphify when investigating stale or incorrect graph output or when the user explicitly asks to skip Graphify.
- If Graphify is unavailable, the graph is missing or a query fails, trace dependencies directly through source, callers and tests. Disclose the limitation. If a required graph update cannot run or fails, report it as outstanding and treat the graph as potentially stale.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
