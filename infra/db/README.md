# Database initialization

The API packages [the current schema](migrations/V0001__baseline.sql) in its jar. Spring Boot runs Flyway on startup and Hibernate validates the mappings. On an empty database Flyway creates the schema. Starting the same build again reuses that schema.

During pre-production, edit this single baseline directly and verify against a fresh, isolated database. Point local or staging provisioning at a new database when its schema is stale. Keep any database containing work someone needs until its owner authorizes disposal. See the [project rules](../../AGENTS.md).
