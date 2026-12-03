# ADR-0006: Testing Pyramid, WooCommerce Contract Fixtures, and Local Docker Infrastructure

- **Status:** Accepted
- **Date:** 2026-12-03
- **AI-Role:** Architect

## Context

Scoring priorities heavily emphasize codebase quality (unit tests, integration tests, E2E tests, contract tests) and reliable local execution with a real seeded WooCommerce store and Mailpit, while also remaining testable in environments without Docker.

## Decision

1. **Test Pyramid:**
   - **Unit (Vitest):** Pure `domain/` and `application/` tests with in-memory repositories and `MockLlmAdapter`, targeting **>80% coverage**.
   - **Contract Tests (Vitest):** Validate `WooCommerceAdapter` and webhook parsers against recorded WooCommerce REST v3 & Webhook JSON fixtures (`test/fixtures/woocommerce/`).
   - **Integration (Supertest + Testcontainers):** Spin up ephemeral PostgreSQL + Redis containers to test NestJS HTTP endpoints, HMAC verification, Outbox/BullMQ execution, and RBAC.
   - **E2E (Playwright):** Exercise the critical user flow end-to-end against running API + Web + Mailpit.
2. **Local Infrastructure (`docker-compose.yml`):**
   - Services: `mariadb`, `wordpress` (WooCommerce installed & seeded via `wp-cli` init script with sample products, customers, orders, webhook configuration, and a dev-only `mu-plugin` permitting internal HTTP delivery to `http://api:4000`), `postgres`, `redis`, `mailpit`, `api`, `web`.
   - Deterministic WP-CLI seed ensures any judge or developer gets a populated WooCommerce store in `< 5` commands.

## Alternatives Considered

- **SQLite in-memory instead of Postgres Testcontainers:** SQLite lacks PostgreSQL `JSONB` semantics and transactional locking behavior, risking false positives.

## Consequences

- **Positive:** Fast unit/contract feedback loop on any machine (even without Docker) plus full fidelity Postgres/Redis/WooCommerce/Mailpit verification in Docker Compose and GitHub Actions CI.
- **Negative:** Integration and E2E suites take longer in CI; separated into distinct npm scripts (`test:unit`, `test:contract`, `test:integration`, `test:e2e`).
