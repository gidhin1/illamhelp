## Pre-production project rules

IllamHelp has not launched. Maintain one current product and data contract across the API, member web, admin, Android and iPhone. Apply each change to every affected surface, test, fixture and document in the same change. Replace superseded implementations directly. Do not introduce parallel app versions, legacy endpoints, compatibility fallbacks, version selectors or old-client rollout paths.

Define database changes in the fresh-install schema. Development data is disposable for schema design. Do not write upgrade migrations, historical backfills or dual-read/dual-write paths to preserve old development data. Use the existing provisioning and deployment process to test a fresh database. This rule does not authorize deleting an existing database.

Use unnumbered first-party HTTP and RPC paths, event contracts and UI labels. Toolchain identifiers required to build or deploy, dependency pins, object identities and legal consent receipts serve distinct operational purposes.

Only the project owner’s explicit announcement that IllamHelp has launched permits removal of this rule.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, invoke the `skill` tool with `skill: "graphify"` before doing anything else.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
