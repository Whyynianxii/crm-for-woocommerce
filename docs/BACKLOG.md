# Prioritised Product Backlog

Execution follows **vertical slices** where every slice includes implementation, unit tests, integration/contract tests, documentation updates, and a `Reviewer` pass.

**MVP Cutoff Rule:** Completing **Slices 0–3** guarantees a fully functional, end-to-end demoable CRM (seeded WooCommerce -> real-time webhook & backfill sync -> Customer 360 & Order tracking UI -> automated Mailpit email & communication log).

---

## MVP Slices (Must-Have / Demoable Core)

### Slice 0 — Repository, Local Infra & CI (`P0`)
- [ ] Monorepo layout (`apps/api`, `apps/web`, shared Zod schemas/types)
- [ ] `docker-compose.yml` (`mariadb`, `wordpress` + WooCommerce + `wp-cli` auto-seed script for products/customers/orders/webhooks + dev-only `mu-plugin` allowing internal Docker HTTP webhooks, `postgres`, `redis`, `mailpit`, `api`, `web`)
- [ ] `.env.example` with zero hardcoded secrets + fail-fast startup env validation (`JWT_SECRET`, `WOO_WEBHOOK_SECRET`, etc.)
- [ ] Prisma schema baseline + initial migration
- [ ] ESLint, Prettier, TypeScript strict config, Vitest setup
- [ ] GitHub Actions CI (`lint`, `typecheck`, `test:unit`, `test:contract`, `build`)

### Slice 1 — WooCommerce Adapter, Backfill, Webhooks & Persistence (`P0`)
- [ ] Pure `domain/` entities (`Customer`, `Order`, `OrderItem`, `Refund`) & `WooCommercePort`
- [ ] `WooCommerceAdapter` (REST v3 paginated client using `X-WP-TotalPages` + exponential backoff)
- [ ] Raw-body HMAC-SHA256 webhook receiver (`X-WC-Webhook-Signature`, length-checked `timingSafeEqual`, clean handling of WooCommerce `webhook_id=...` test pings)
- [ ] `WebhookInbox` idempotency (`UNIQUE(deliveryId)`), atomic/recoverable BullMQ enqueue + `PENDING` orphan sweeper, `wooUpdatedAt` out-of-order guard with canonical diff tie-breaker, `order.deleted` soft-delete (`deletedAt`) + LTV recalc, guest (`customer_id=0` + empty-email quarantine) resolution
- [ ] Transactional `OutboxEvent` + BullMQ worker + `DeadLetterEvent` (`status`, `replayCount`) persistence
- [ ] Nightly reconciliation cron (`modified_after`) + `SyncCursor` tracking
- [ ] Contract tests using recorded WooCommerce JSON fixtures + integration tests

### Slice 2 — Auth, Customer 360 & Order Tracking UI (`P0`)
- [ ] Role-based auth (`admin`, `agent`) with `HttpOnly` JWT cookie + `POST /api/v1/auth/logout`, rate-limited `/auth/login`, same-origin Next.js proxy / CSRF guard, and `RolesGuard`
- [ ] `OrderLifecycleStateMachine` (including `deleted` state) + outbound status/tracking note (`customer_note: true`) push-back to WooCommerce with `wooSyncStatus` tracking and canonical-field hash echo-loop suppression
- [ ] Deterministic `RfmScoringStrategy` + qualifying-status LTV recalculation (`processing`/`completed` minus `refundedCents`)
- [ ] Next.js UI: Login, Customer List (search/filter), Customer 360 (orders, LTV, RFM badge, unified timeline), Order List, Order Detail (status timeline, refunds, shipment tracking form, push to Woo)

### Slice 3 — Templates, Automation Engine & Mailpit Comms (`P0`)
- [ ] `MessageTemplateFactory` (variable interpolation with HTML escaping + CRLF subject-header stripping)
- [ ] `NotificationSender` Strategy port + `MailpitSmtpSender` adapter
- [ ] `Observer` automation engine (`Trigger -> Condition -> Delay -> Action`) via BullMQ delayed jobs with `AutomationRun` uniqueness idempotency key and execution-time eligibility/consent re-check
- [ ] Seeded MVP rules: **First Purchase Thank-You** & **Order Shipped Notification**
- [ ] HMAC-signed unsubscribe token (`GET` confirmation view, `POST` mutation + RFC 8058 `List-Unsubscribe-Post`) + `ConsentHistory`
- [ ] Template Editor UI, Automation Rules UI, sanitized per-customer Communication Log (`GET /customers/:id/communications`)

---

## Feature Expansion Slices (Post-MVP)

### Slice 4 — Segments, Tags/Notes/Custom Fields, Merge, CSV & GDPR (`P1`)
- [ ] Rule-based `Segment` model + `SegmentRuleEvaluator` Strategy + `/segments/preview` & `/segments/:id/customers`
- [ ] Tags (`/tags`), internal CRM notes, and schema-validated custom fields (`/custom-fields`) on Customer 360
- [ ] Duplicate customer detection + transactional `CustomerMerge` (re-links orders/notes/comms, neutralizes secondary stub `email`/`wooCustomerId`, resolves `mergedIntoId` chains during sync, recalculates LTV/RFM)
- [ ] Admin-only CSV import (with row error report) & filtered CSV export
- [ ] Admin-only GDPR JSON export & deep PII anonymization delete (scrubs Customer, Notes, CommunicationLog, AgentAuditLog, Webhook/Outbox/DLQ payloads; cancels pending jobs; blocks re-ingestion)
- [ ] Additional automation rules: **60-Day Win-Back** & **Review Request**

### Slice 5 — Agentic AI Suite (`P1`)
- [ ] `LlmPort` + `AnthropicLlmAdapter` (tool use) + deterministic `MockLlmAdapter`
- [ ] Read-only agent tools (`get_customer`, `get_orders`, `get_communications`), prompt-injection delimiters, and `anonymizedAt === null` guard
- [ ] **Customer Insight Agent** (summary + next-best-action)
- [ ] **Outreach Agent** (persists `DRAFT` communication; human edits/approves via UI before `POST /communications/send`)
- [ ] **Segment Agent** (natural language -> Zod AST allowlist validated `SegmentRule` JSON)
- [ ] `AgentAuditLog` viewer & comprehensive deterministic agent unit/integration tests

### Slice 6 — Analytics Dashboard, Sync Health & Accessibility (`P2`)
- [ ] Analytics queries (`from`, `to` params) & UI cards: revenue over time, repeat-purchase rate, monthly cohort retention matrix (first qualifying order month), segment sizes
- [ ] Sync Health & Dead-Letter Queue UI (inspect failed payloads, trigger backfill/reconcile, one-click DLQ replay with fresh BullMQ `jobId`)
- [ ] Keyboard navigation, ARIA labels, contrast & empty/loading/error state polish

### Slice 7 — E2E Verification, Deployment & Final Submission (`P2`)
- [ ] Playwright E2E suite: signed webhook -> customer appears -> automation fires -> email verified in Mailpit & Comm Log -> HITL Outreach draft approved
- [ ] Coverage verification (>80% on `domain/` and `application/`)
- [ ] Exported OpenAPI 3.1 specification (`docs/openapi.json`)
- [ ] `README.md`, `CONTRIBUTING.md`, `docs/ARCHITECTURE.md`, `docs/RUNBOOK.md`, `docs/VIDEO_PROCESS_SCRIPT.md`, `docs/SUBMISSION.md`
