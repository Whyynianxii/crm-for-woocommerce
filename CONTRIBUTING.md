# Contributing to CRM-for-WooCommerce

## Architecture Rules

1. **Hexagonal Boundaries:**
   - `apps/api/src/domain/` MUST NOT import `@nestjs/*`, `@prisma/client`, `bullmq`, `nodemailer`, or `@anthropic-ai/sdk`.
   - `apps/api/src/application/` depends ONLY on `domain/`, `@crm/shared`, and abstract ports in `application/ports/`.
   - All external I/O adapters live in `apps/api/src/infrastructure/`.
2. **Validation & Security:**
   - Validate all external HTTP inputs and LLM outputs with Zod schemas.
   - Never hardcode secrets; add new configuration keys to `.env.example` and `loadAppConfig()`.
   - Register static NestJS routes (e.g. `/customers/duplicates`) before parameterized `:id` routes.

## Test & Quality Commands

```bash
npm install
npm run prisma:generate
npm run lint
npm run format:check
npm run typecheck
npm run test:coverage           # Unit tests + >80% domain/application coverage gate
npm run test:contract           # Recorded WooCommerce REST v3 contract tests
npm run test:integration        # NestJS + Supertest HTTP integration tests
npm run test:integration:docker # Testcontainers Postgres + Redis (requires Docker)
npm run test:e2e                # Playwright E2E suite
npm run openapi:export          # Regenerate docs/openapi.json
```

## Git Commit & AI Visibility Convention

- Use [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`.
- Include an `AI-Role:` trailer (`Planner`, `Architect`, `Implementer`, `Test-Writer`, `Reviewer`, `Doc-Writer`).
- Update `docs/AI_USAGE.md` after every major module and `Reviewer` pass.
