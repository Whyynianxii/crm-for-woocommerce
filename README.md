# CRM-for-WooCommerce

A production-grade Customer Relationship Management system integrating with **WooCommerce** (REST API v3 + HMAC-SHA256 Webhooks), built on **Hexagonal Architecture (Ports & Adapters)**, event-driven **Outbox + BullMQ** workflows, **Mailpit** email delivery, and **Agentic AI** with human-in-the-loop (HITL) approval.

---

## Quick Start (< 5 Commands)

### Option A: Full Stack via Docker Compose (WordPress + WooCommerce + Postgres + Redis + Mailpit)

```bash
cp .env.example .env
docker compose up -d --build
```

Once healthy:
- **CRM Web UI:** `http://localhost:3000` (seed accounts configured in `.env`, e.g. `admin@crm-demo.local`)
- **CRM API & Swagger Docs:** `http://localhost:4000/api/docs`
- **WooCommerce Store:** `http://localhost:8080` (auto-seeded with products, customers, orders & webhooks)
- **Mailpit Inbox:** `http://localhost:8025`

Trigger initial backfill from **Sync Health** (`/sync-health`) or `POST /api/v1/sync/backfill`.

### Option B: Fast Local Mode (Node.js 22+ only, Zero External Infra)

```bash
npm install
npm run prisma:generate && npm run build
STORAGE_DRIVER=memory QUEUE_DRIVER=memory WOO_PROVIDER=mock EMAIL_PROVIDER=memory LLM_PROVIDER=mock node apps/api/dist/main.js
npm run start --workspace=apps/web
```

---

## Key Features

- **WooCommerce Hybrid Sync:** Paginated REST API v3 backfill (`X-WP-TotalPages`), raw-body HMAC-SHA256 webhook verification (`timingSafeEqual`), `WebhookInbox` idempotency + 60s orphan sweeper, `canonicalHash` echo-loop guard, outbound status/tracking note push-back, nightly delta reconciliation, and a Dead-Letter Queue UI with one-click replay.
- **Customer Data Management:** Customer 360 profile (orders, qualifying LTV, deterministic RFM score, unified chronological timeline, tags with add/remove, notes, schema-validated custom fields), rule-based segments (manual builder + match viewer), duplicate detection & transactional merge, CSV import/export (formula-injection safe), and deep GDPR export/anonymization.
- **Order Tracking:** Filterable orders list, `OrderLifecycleStateMachine` status transitions, refunds list, shipment tracking notes pushed to WooCommerce (`customer_note: true`), and status timeline.
- **Communication Workflows:** `MessageTemplateFactory` (HTML-escaped variables & CRLF-stripped subjects), template create/edit UI, `Observer` automation rules (`First Purchase Thank-You`, `Order Shipped`, `60-Day Win-Back` with manual/scheduled sweep, `7-Day Review Request`), signed two-step unsubscribe (`GET` read-only, `POST` mutation + RFC 8058), Mailpit SMTP delivery, and sandboxed Communication Log.
- **Analytics & Data Visualization:** Executive Overview with `7D / 30D / 90D / All` range pills, Proactive CRM Intelligence signals, Recent Store Activity, **Order & Day Analysis** (`/analysis/orders`: daily revenue curve, orders per day, Mon–Sun day-of-week analysis, order value histogram, status donut, highest vs least orders, CSV export), **Customer & Product Analysis** (`/analysis/customers`: lifecycle donut, 0–100 health score distribution, Top 10 LTV horizontal chart, Pareto concentration, top products), and monthly cohort retention.
- **Agentic AI (`LlmPort`):**
  - **Customer Insight Agent** (`get_customer`, `get_orders`, `get_communications` -> summary + next-best-action)
  - **Outreach Agent** (persists `DRAFT` -> human reviews/edits -> approves send)
  - **Segment Agent** (natural language -> Zod AST-allowlisted rule JSON)
  - Full tool-call audit log viewer (`/sync-health`) + deterministic `MockLlmAdapter` for offline/CI tests.

---

## Architecture Overview

Backend (`apps/api/src`) enforces strict **Hexagonal Architecture**:
- `domain/` — Pure TypeScript entities, `OrderLifecycleStateMachine`, `RfmScoringStrategy`, `AstSegmentEvaluationStrategy`, domain events.
- `application/` — Ports & use cases (`WooSyncUseCase`, `CustomerUseCase`, `OrderUseCase`, `AutomationEngineUseCase`, `MessageTemplateFactory`, `SegmentUseCase`, `AnalyticsUseCase`, `AiAgentsUseCase`).
- `infrastructure/` — Prisma/PostgreSQL & In-Memory repositories, `WooCommerceHttpAdapter`, `BullMqJobQueue`, `MailpitSmtpSender`, `AnthropicLlmAdapter` / `MockLlmAdapter`, `JwtTokenService`.
- `interfaces/` — NestJS REST controllers, raw-body webhook handler, Zod validation, RBAC guards, Next.js App Router UI (`apps/web`) with same-origin `/api/proxy`.

See [ARCHITECTURE.md](./docs/ARCHITECTURE.md), [IMPLEMENTATION_PLAN.md](./docs/IMPLEMENTATION_PLAN.md), and [ADRs](./docs/adr/).

---

## Environment Variables

See [.env.example](./.env.example) for the complete annotated list:
- `DATABASE_URL`, `REDIS_URL`, `STORAGE_DRIVER` (`prisma` | `memory`), `QUEUE_DRIVER` (`bullmq` | `memory`)
- `JWT_SECRET`, `UNSUBSCRIBE_SECRET` (required `>= 32` chars in production)
- `WOO_PROVIDER` (`http` | `mock`), `WOO_BASE_URL`, `WOO_CONSUMER_KEY`, `WOO_CONSUMER_SECRET`, `WOO_WEBHOOK_SECRET`
- `EMAIL_PROVIDER` (`smtp` | `memory`), `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`
- `LLM_PROVIDER` (`mock` | `anthropic`), `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`

---

## Verification & Documentation

```bash
npm run lint && npm run typecheck
npm run test:coverage   # Unit tests (>95% domain/application line coverage)
npm run test:contract   # WooCommerce REST v3 recorded-fixture contract tests
npm run test:integration # NestJS + Supertest API integration tests
npm run test:e2e        # Playwright E2E critical flow
```

- [Architecture Guide](./docs/ARCHITECTURE.md) | [OpenAPI Spec](./docs/openapi.json) | [Runbook](./docs/RUNBOOK.md)
- [Assumptions](./docs/ASSUMPTIONS.md) | [AI Usage Log](./docs/AI_USAGE.md) | [Subagent Roles](./AGENTS.md)
- [Plan Video Script](./docs/VIDEO_PLAN_SCRIPT.md) | [Process Video Script](./docs/VIDEO_PROCESS_SCRIPT.md) | [Submission Pack](./docs/SUBMISSION.md)
