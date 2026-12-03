# Submission Pack (`docs/SUBMISSION.md`)

Ready-to-paste content for the challenge submission form.

---

## Project Name
**CRM-for-WooCommerce**

## Project Summary
CRM-for-WooCommerce is a full-stack, Hexagonal-Architecture Customer Relationship Management platform built to solve WooCommerce's fragmented customer relationships. Using a **Hybrid REST API v3 + HMAC-SHA256 Signed Webhook** integration, it synchronizes customers, guest checkouts, orders, refunds, and tracking notes without slowing down WooCommerce checkout. It delivers a unified **Customer 360** profile (LTV, deterministic RFM scoring, tags, notes, custom fields, duplicate merge, GDPR export/anonymization), **Order Lifecycle Tracking** with bidirectional WooCommerce push-back, **Event-Driven Communication Workflows** (templates, delayed automations, two-step signed unsubscribe, Mailpit SMTP), **Cohort & Revenue Analytics**, and three audited **Agentic AI** assistants with human-in-the-loop (HITL) outreach approval.

## Tech Stack
- **Backend:** TypeScript, NestJS 11, PostgreSQL 16, Prisma 6, Redis 7 + BullMQ, Zod, `@nestjs/swagger` (OpenAPI 3.0), `sanitize-html`, `nodemailer`
- **Frontend:** Next.js 15 (App Router), React 19, Tailwind CSS v4, TanStack Query v5, Lucide icons, same-origin `/api/proxy` CSRF boundary
- **WooCommerce Integration:** Official WooCommerce REST API v3 + raw-body HMAC-SHA256 Webhooks (`X-WC-Webhook-Signature` with `crypto.timingSafeEqual`)
- **AI Features:** Anthropic Messages API (`@anthropic-ai/sdk`) tool use behind a hexagonal `LlmPort` with a deterministic `MockLlmAdapter` for CI/offline testing
- **Testing & CI:** Vitest (>95% domain/application coverage), WooCommerce recorded-fixture contract tests, Supertest API integration tests, Testcontainers (Postgres + Redis), Playwright E2E, GitHub Actions CI
- **Local Infra:** `docker-compose.yml` (WordPress + WooCommerce + MariaDB + automated WP-CLI seeder + dev HTTP webhook `mu-plugin`, PostgreSQL, Redis, Mailpit)

## How AI Tools Were Used
1. **Explicit Subagent Roles (`AGENTS.md`):** Separated engineering passes into **Planner**, **Architect**, **Implementer**, **Test-Writer**, **Reviewer**, and **Doc-Writer**, tracked via Conventional Commit trailers (`AI-Role: <Role>`).
2. **Transparent AI Audit Log (`docs/AI_USAGE.md`):** Recorded every milestone's intent, generated output, human/reviewer corrections, and lessons learned.
3. **Independent Reviewer Passes:** Invoked a fresh-context `reviewer` subagent after planning and after code slices, catching real defects early—such as `GET` email-prefetch unsubscribe mutations, incomplete GDPR payload scrubbing across webhook/audit logs, BullMQ enqueue race conditions, and WordPress `wp_safe_remote_post()` blocking internal Docker webhooks.

## Agentic AI Highlights (In-Product)
- **Customer Insight Agent:** Bounded tool-use loop (`get_customer`, `get_orders`, `get_communications`) producing Zod-validated churn risk summaries, next-best actions, and talking points.
- **Outreach Agent (HITL):** Drafts personalized emails using live CRM tools and persists them strictly as `DRAFT` records; a human (`admin`/`agent`) must inspect, optionally edit, and explicitly click **Approve & Send** before SMTP dispatch.
- **Segment Agent:** Compiles natural-language queries (e.g., *"VIP customers who spent $100+"*) into a strict Zod AST-allowlisted `SegmentRuleAst` (never raw SQL).
- **Guardrails:** Read-only customer-scoped tools, `<untrusted_crm_data>` prompt-injection delimiters, GDPR `anonymizedAt === null` blocks, and immutable `AgentAuditLog` tool-call traces.

## How to Run Locally
- **Docker Compose (<5 commands):**
  ```bash
  cp .env.example .env
  docker compose up -d --build
  ```
- **Node.js Standalone Demo Mode (no Docker required):**
  ```bash
  npm install && npm run prisma:generate && npm run build
  STORAGE_DRIVER=memory QUEUE_DRIVER=memory WOO_PROVIDER=mock EMAIL_PROVIDER=memory LLM_PROVIDER=mock node apps/api/dist/main.js
  npm run start --workspace=apps/web
  ```
- **Tests:** `npm run test:coverage && npm run test:contract && npm run test:integration && npm run test:e2e`

## Links
- **Repository URL:** `<ADD_GITHUB_REPO_URL>`
- **Deployed Demo URL:** `<ADD_DEPLOYED_URL>`
- **Video 1 (Plan — 2 min):** `<ADD_VIDEO_1_URL>` (Script: `docs/VIDEO_PLAN_SCRIPT.md`)
- **Video 2 (Process & Demo — 2 min):** `<ADD_VIDEO_2_URL>` (Script: `docs/VIDEO_PROCESS_SCRIPT.md`)

## Known Limitations
1. **Single-Store UI in v1:** The database schema uses `storeId` composite unique keys (`UNIQUE(storeId, wooOrderId)`, etc.) for multi-store readiness, while v1 configures one store via environment variables.
2. **Email Channel Implemented First:** `NotificationSender` uses the Strategy pattern so SMS/WhatsApp adapters can plug in without modifying workflows; v1 ships SMTP/Mailpit email delivery.
3. **Docker-Dependent Suites on Non-Docker Hosts:** `Testcontainers` (`test:integration:docker`) and `docker-compose.yml` require Docker Engine; on hosts without Docker, all unit, contract, Supertest API integration, and Playwright E2E suites run against the hexagonal `InMemory` + `Mock` adapters.
