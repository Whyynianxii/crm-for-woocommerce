# AGENTS.md — AI Subagent Roles & Operating Protocol

This project (**CRM-for-WooCommerce**) uses a structured multi-role AI workflow so that every artifact, architectural decision, code module, test suite, and document is produced with clear separation of concerns and verifiable review passes.

## Subagent Roles

| Role | Primary Responsibility | Inputs | Outputs | Commit Trailer |
| :--- | :--- | :--- | :--- | :--- |
| **Planner** | Breaks down the challenge brief into scope, assumptions, prioritised vertical slices, risks, and demoable MVP boundaries. | Challenge brief, constraints, timeline | `docs/IMPLEMENTATION_PLAN.md`, `docs/ASSUMPTIONS.md`, backlog milestones | `AI-Role: Planner` |
| **Architect** | Evaluates trade-offs, designs the hexagonal boundaries, data model (ERD), sync/idempotency protocols, and authors ADRs. | Requirements, WooCommerce API/Webhook specs | `docs/adr/*.md`, `docs/ARCHITECTURE.md`, Mermaid diagrams, port/interface contracts | `AI-Role: Architect` |
| **Implementer** | Writes clean, modular TypeScript across `domain/`, `application/`, `infrastructure/`, `interfaces/`, and the Next.js frontend following the approved ADRs and tactical patterns. | Slice spec, ADRs, port contracts | Backend NestJS modules, Prisma schema/migrations, BullMQ workers, Next.js UI | `AI-Role: Implementer` |
| **Test-Writer** | Designs and implements unit tests (Vitest), WooCommerce contract fixture tests, integration tests (Supertest + Testcontainers), and Playwright E2E flows targeting >80% domain/application coverage. | Domain/application specs, recorded WooCommerce fixtures | `*.spec.ts`, `*.integration.spec.ts`, `*.contract.spec.ts`, `e2e/*.spec.ts` | `AI-Role: Test-Writer` |
| **Reviewer** | Performs an independent post-module audit checking security (HMAC, RBAC, PII/GDPR, injection), edge cases (out-of-order webhooks, retries, bidirectional sync loops), and hexagonal/pattern compliance. | Git diff, source files, test results | Review findings logged in `docs/AI_USAGE.md`; fixes requested before slice sign-off | `AI-Role: Reviewer` |
| **Doc-Writer** | Maintains user-facing and operational docs: `README.md`, `CONTRIBUTING.md`, `docs/RUNBOOK.md`, `docs/SUBMISSION.md`, OpenAPI spec, and 2-minute video scripts. | Codebase, test outputs, architecture & plan docs | `README.md`, `CONTRIBUTING.md`, `docs/RUNBOOK.md`, `docs/VIDEO_*.md`, `docs/SUBMISSION.md` | `AI-Role: Doc-Writer` |

## Workflow Rules

1. **Separate Passes:** Implementation (`Implementer`), test authoring (`Test-Writer`), and verification (`Reviewer`) are executed as distinct passes so the reviewer critiques with fresh context rather than rubber-stamping its own output.
2. **Vertical Slices:** Every feature slice delivers end-to-end value: code + unit tests + contract/integration tests + docs update + Reviewer pass.
3. **Traceable Commits:** Every commit follows [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`) and includes a git trailer indicating the primary AI role:
   ```text
   docs(plan): add hexagonal implementation plan and WooCommerce comparison

   AI-Role: Planner
   ```
4. **Honest AI Logging:** Every major step is recorded in `docs/AI_USAGE.md` with:
   - Prompt / Intent
   - What the AI produced
   - What the engineer verified or corrected (including mistakes caught)
   - What was learned
5. **No Hardcoded Secrets:** Credentials, API keys, and webhook secrets live exclusively in environment variables documented in `.env.example`.
