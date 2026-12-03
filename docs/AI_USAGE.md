# AI Usage Log (`docs/AI_USAGE.md`)

This log transparently tracks how AI assistants and subagent roles were used at each milestone of **CRM-for-WooCommerce**, including what was generated, what the human/lead engineer verified or corrected, and concrete lessons learned.

---

## Phase 1 — Planning, Architecture & Review

### Step 1.1: WooCommerce Integration Research & Implementation Plan (`AI-Role: Planner`)
- **Prompt / Intent:** Evaluate WooCommerce integration options (REST API v3 polling vs. Custom WordPress PHP Plugin vs. Webhooks vs. Hybrid), define MVP vs. full scope, Mermaid architecture & ERD, sync strategy, API surface, risks, test strategy, and deployment plan.
- **What AI Produced:**
  - Verified WooCommerce REST API v3 pagination headers (`X-WP-Total`, `X-WP-TotalPages`, `Link`) and HMAC-SHA256 webhook signature details (`X-WC-Webhook-Signature` over raw request body) via web search.
  - Drafted `AGENTS.md`, `docs/ASSUMPTIONS.md`, `docs/IMPLEMENTATION_PLAN.md`, and `docs/BACKLOG.md` organized into 8 vertical slices with Slices 0–3 as a strict demoable MVP.
- **What Was Verified / Corrected:** Verified local host environment (`Node v24.21.0`, `npm 11.19.0`, Git via GitHub Desktop, and absence of Docker CLI on the local workstation) and documented the native Node vs. CI/Docker split in `docs/ASSUMPTIONS.md`.
- **What Was Learned:** Separating Slices 0–3 as a hard MVP cutoff keeps every required pillar (Woo sync, Customer 360/Orders, Mailpit automation) demoable early without blocking on analytics or AI agents.

### Step 1.2: Architecture Decision Records & Video Plan Script (`AI-Role: Architect`, `AI-Role: Doc-Writer`)
- **Prompt / Intent:** Author 6 ADRs covering WooCommerce integration, Hexagonal Architecture + tactical patterns, PostgreSQL/Prisma + Redis/BullMQ, Agentic AI (`LlmPort` + HITL + deterministic `MockLlmAdapter`), Next.js + RBAC auth, and Testing/Docker infrastructure, plus a timestamped 2-minute `VIDEO_PLAN_SCRIPT.md`.
- **What AI Produced:** `docs/adr/0001` through `0006` and `docs/VIDEO_PLAN_SCRIPT.md`.
- **What Was Verified / Corrected:** Ensured all 7 required named patterns (Adapter, Repository, Strategy, Observer, Outbox + idempotency, Factory, State Machine) map explicitly to `domain/`, `application/`, `infrastructure/`, and `interfaces/` layers.
- **What Was Learned:** Keeping ADRs short and decision-focused forces explicit trade-offs (e.g., why `MockLlmAdapter` must share the exact same Zod schemas and tool-use loop as `AnthropicLlmAdapter`).

### Step 1.3: Independent Phase 1 Audit (`AI-Role: Reviewer`)
- **Prompt / Intent:** Run a fresh-context `reviewer` subagent across all Phase 1 planning docs to catch security flaws, distributed-systems edge cases, and ERD/API inconsistencies before writing code.
- **What AI Produced (Mistakes Caught!):**
  The Reviewer subagent uncovered **4 Blockers, 6 Majors, and 6 Minors**:
  1. **Unsubscribe IDOR & Email-Prefetch Mutation (Blocker B1):** `GET /api/v1/unsubscribe/:token` could mutate state on email scanner prefetch.
  2. **Incomplete GDPR Anonymization & Re-Hydration Risk (Blocker B2):** Initial draft missed scrubbing `CommunicationLog.subject`, `Note.body`, `AgentAuditLog`, and `WebhookInbox`/`OutboxEvent`/`DeadLetterEvent` payloads, and left `wooCustomerId` intact.
  3. **WebhookInbox + BullMQ Enqueue Race (Blocker B3):** Needed `ENQUEUE_FAILED` recovery + 60s `PENDING` orphan sweeper.
  4. **Docker WordPress SSRF Guard Blocking Local Webhooks (Blocker B4):** WordPress `wp_safe_remote_post()` blocks `http://api:4000` without a dev-only `mu-plugin`.
  5. **Echo-Loop & Consistency Fixes (Majors M1–M6, Minors 1–6):** Switched echo-loop guard from blind time window to `canonicalHash`; added `Order.deletedAt`, `POST /auth/logout`, same-origin Next.js proxy CSRF boundary, and full ERD attributes.
- **What Was Verified / Corrected:** Updated all Phase 1 docs and ADRs to resolve every finding.

---

## Phase 2 — Vertical Slice Implementation, Tests & Review

### Step 2.1: Slices 0–1 — Monorepo, Infra, Prisma & Hexagonal Sync Engine (`AI-Role: Implementer`)
- **Prompt / Intent:** Scaffold npm workspaces (`packages/shared`, `apps/api`, `apps/web`), `docker-compose.yml`, WP-CLI seeder + dev `mu-plugin`, Prisma schema, pure `domain/` layer, and `WooSyncUseCase`.
- **What AI Produced:** Full monorepo config, Prisma schema, GitHub Actions CI workflow, pure `domain/` entities/services (`OrderLifecycleStateMachine`, `DefaultRfmScoringStrategy`, `AstSegmentEvaluationStrategy`), `WooCommerceHttpAdapter`, `MockWooCommerceAdapter`, and `WooSyncUseCase`.
- **What Was Verified / Corrected:**
  - Caught that `tsx` / `esbuild` strips TypeScript `design:paramtypes` metadata required by NestJS constructor DI during Vitest integration runs (`Nest can't resolve dependencies of AppModule`). Added explicit `@Inject(...)` decorators on all NestJS controllers, guards, and `AppModule` constructor parameters so both `tsc` and `esbuild`/`tsx` resolve DI cleanly.
  - Caught a relative path mismatch (`../../docs/openapi.json` vs `../../../../docs/openapi.json`) in `export-openapi.ts` when executed from `dist/`; fixed via `process.cwd()` resolution and successfully generated `docs/openapi.json`.
- **What Was Learned:** Always annotate NestJS constructors with explicit `@Inject(...)` in monorepos using `esbuild`/`vitest`/`tsx` alongside `tsc`.

### Step 2.2: Slices 2–5 — Customer 360, Order Tracking, Workflows, Agentic AI & Next.js UI (`AI-Role: Implementer`)
- **Prompt / Intent:** Implement `CustomerUseCase` (360, merge, CSV, GDPR), `OrderUseCase`, `MessageTemplateFactory`, `AutomationEngineUseCase` + `MailpitSmtpSender`, `SegmentUseCase`, `AnalyticsUseCase`, `AiAgentsUseCase` (Insight, HITL Outreach, Segment) + `MockLlmAdapter`, and all 10 Next.js App Router pages behind `/api/proxy`.
- **What AI Produced:** Complete backend use cases, Prisma & InMemory repositories, NestJS controllers with Swagger metadata, and responsive Tailwind + TanStack Query UI.
- **What Was Verified / Corrected:** Verified full Next.js production build (`next build`) across all 10 routes and fixed 2 unused imports caught by `eslint`.
- **What Was Learned:** Rendering email HTML logs inside `<iframe sandbox="" srcDoc={...} />` alongside backend `sanitize-html` prevents Stored XSS in the UI with zero client-side sanitizer overhead.

### Step 2.3: Unit, Contract, Integration & Playwright E2E Suites (`AI-Role: Test-Writer`)
- **Prompt / Intent:** Build Vitest unit suites (>80% domain/application coverage), WooCommerce recorded-fixture contract tests, NestJS + Supertest API integration tests, Testcontainers Postgres/Redis tests, and Playwright E2E critical flow.
- **What AI Produced:** 7 unit test files (27 tests), 1 contract test suite against local HTTP fixture server (2 tests), 1 full NestJS Supertest integration suite (2 tests), 1 Testcontainers suite, and Playwright `critical-flow.spec.ts`.
- **What Was Verified / Corrected:**
  - Initial `Orders` unit test failed because `1Z999AA101` is rendered in the email `html` body rather than `subject`, and `normalizeWooOrderStatus` needed a fallback when `status` is omitted in malformed payloads; fixed both.
  - Initial Playwright E2E run passed login, signed webhook ingestion, Customer 360 verification, automation email check, AI Insight & Outreach HITL approval, and failed only on strict-mode text matching (`First Purchase Thank-You` appearing in rule card, select option, and template card); fixed with `.first()`.
- **What Was Learned:** Achieving >95% line/statement coverage on pure `domain/` + `application/` layers in <3s makes edge-case regression testing effortless.

### Step 2.4: Independent Phase 2 Code Audit (`AI-Role: Reviewer`)
- **Prompt / Intent:** Run a fresh-context `reviewer` subagent across all backend, frontend, and Docker/WP-CLI source files.
- **What AI Produced (Mistakes Caught!):**
  The Phase 2 Reviewer caught **4 Blockers, 9 Majors, and 6 Minors**:
  1. **Webhook Silent Drop >200 Rows (Blocker #1):** `processWebhookInboxItem` queried `listWebhookInbox(200)` instead of `findWebhookInboxById(id)`. Fixed by adding `findWebhookInboxById` to `SyncRepository` + Prisma/InMemory implementations.
  2. **DLQ Replay Routing & Duplicate DLQ Rows (Blocker #2):** `onDlqReplay` routed every replay to `ingestWooOrder` regardless of `topicOrJob`. Fixed routing for `customer.*`, `order.deleted`, and `order.*`.
  3. **GDPR Substring Wipe Bug (Blocker #3):** `PrismaSyncRepository.scrubCustomerPayloads` matched `str.includes(String(wooCustomerId))`, which could match unrelated payloads containing small integers (e.g. `1`, `12`). Replaced with structured field matching (`payload.customer_id === wooCustomerId`, `customer.*` `payload.id`, exact email) and batched cursor pagination.
  4. **Out-of-Order Date `Z` Bug, `canonicalHash` Drift & Orphan Guest Stubs (Blocker #4):** Fixed `parseWooGmtDate` in `ingestWooCustomer`, aligned `computeOrderCanonicalHash` across `OrderUseCase` & `WooSyncUseCase`, and moved existing-order lookup before guest customer creation in `ingestWooOrder`.
  5. **Security & Correctness Hardening (Majors #5–#13 & Minors):** Required `req.rawBody` without fallback; added Next.js `/api/proxy` `/api/v1/*` path allowlist + CSRF `Origin`/`Sec-Fetch-Site` check; scoped WordPress `mu-plugin` `reject_unsafe_urls` strictly to internal Docker hosts; rewrote `seed.sh` API key SQL using `$wpdb->prepare`; fixed `List-Unsubscribe` proxy path (`/api/proxy/api/v1/unsubscribe/...`); added delayed shipment fallback + draft IDOR validation + atomic run claim; prevented empty CSV cells from wiping existing customer fields; pinned JWT `HS256` algorithm; added Zod pagination bounds and disabled Swagger in `production`.
- **What Was Verified / Corrected:** Applied all fixes and re-ran full lint, typecheck, unit coverage, contract, integration, build, OpenAPI export, and Playwright E2E suites.
- **What Was Learned:** Having an independent AI Reviewer pass audit real code after implementation is indispensable for catching subtle security issues (like substring PII matching, missing `Origin` checks on proxies, and hash field drift between two use cases).

---

## Phase 2.5 — Analytics Deep-Dive, SmartCRM AI Alignment & Final Completeness

### Step 2.5: Order/Day & Customer Analysis + Requirement Gap Closure (`AI-Role: Implementer`, `AI-Role: Test-Writer`, `AI-Role: Doc-Writer`)
- **Prompt / Intent:** Expand analytics with interactive graphs (daily revenue trend, orders per day, day-of-week Mon–Sun, order value histogram, highest/least orders, customer health 0–100 score, Pareto top-20% concentration, proactive CRM insights inspired by `SmartCRM AI`), generate initial Prisma SQL migration for Docker, implement Outbox relay + 60-day win-back sweep, and close UI gaps (Customer 360 Unified Timeline, Order Refunds card, Template Editor update, Manual Segment Builder + match viewer, and AI Agent Audit Log viewer).
- **What AI Produced:**
  - `apps/api/prisma/migrations/0001_init/migration.sql` generated offline via `prisma migrate diff`.
  - Expanded `AnalyticsUseCase`, `AutomationEngineUseCase.runWinbackSweep()`, `WooSyncUseCase.flushPendingOutbox()`, and `POST /api/v1/automations/run-winback`.
  - Built `apps/web/src/components/charts.tsx`, `/analysis/orders`, `/analysis/customers`, Proactive CRM Intelligence cards, Unified Timeline, Refunds card, AI Audit Logs viewer, and Global Quick Search.
- **What Was Verified / Corrected:**
  - Caught that initial `AnalyticsUseCase` additions lowered Vitest branch coverage slightly from `70.93%` to `69.94%` (0.06% below the `70%` threshold) and Playwright strict mode matched two elements on `"Orders Per Day"`. Added targeted branch tests for `at_risk` / 7-day momentum / `runWinbackSweep` / `flushPendingOutbox` and switched Playwright assertion to `getByRole('heading', { name: 'Orders Per Day' })`.
- **What Was Learned:** Comparing our deliverables against both an earlier prototype (`SmartCRM AI`) and the formal requirements checklist caught high-value operational details (like the missing `prisma/migrations` SQL script for Docker and the missing UI viewer for `AgentAuditLog`).

### Phase 2.5 Reviewer Sign-Off & Hardening

- **Role:** `Reviewer` -> `Implementer`
- **Prompt / Intent:** Review all Phase 2.5 changes (Prisma SQL migration, outbox relay, 60-day win-back sweep, Customer 360 timeline/tag removal, Order refunds, Workflows template editing/win-back button, Segments manual rule builder & match preview, Global quick search, Sync Health AI audit log viewer) for security, hexagonal layering, and edge cases.
- **Reviewer Verdict:** Approved with zero blockers; caught three hardening items:
  1. Playwright E2E `getByLabel('Search customers')` conflicted with the new header `aria-label="Quick search customers"` due to substring matching (`{ exact: true }` fix needed).
  2. `OrderUseCase` (`updateStatus`, `addShipment`) enqueued `OutboxEvent` rows as `PENDING` without calling `markOutboxPublished`, which would cause the 60s `flushPendingOutbox` relay to re-publish them once; also duplicate `idempotencyKey` upserts in `PrismaSyncRepository` retain the prior row's `id`, requiring defensive `try/catch` around `markOutboxPublished`/`markOutboxFailed`.
  3. `AutomationEngineUseCase.handleDomainEvent` ignored `event.idempotencyKey` for `customer.inactive_60d`, blocking next-cycle re-enrollment.
- **What Was Verified / Fixed:** Applied all three fixes cleanly (`publishWithOutbox` helper in `OrderUseCase`, defensive `try/catch` in `WooSyncUseCase.dispatchDomainEvent`, cycle-scoped `idempotencyKey` for `customer.inactive_60d`, and `{ exact: true }` in `apps/web/e2e/critical-flow.spec.ts`), then re-ran the complete verification suite (`lint`, `format:check`, `typecheck`, `test:coverage`, `test:contract`, `test:integration`, `build`, `openapi:export`, `test:e2e`).
