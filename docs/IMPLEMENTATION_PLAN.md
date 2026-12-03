# CRM-for-WooCommerce — Implementation Plan

## 1. WooCommerce Integration Options: Research & Selection

To integrate an external CRM with WooCommerce reliably, we evaluated three primary integration models plus a hybrid approach:

| Option | Mechanism | Latency | Checkout Impact | Maintenance & HPOS Safety | Backfill / Drift Recovery | Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **A. REST API v3 Polling Only** | CRM periodically polls `/wp-json/wc/v3/orders` and `/customers` using `modified_after`. | High (minutes) | Zero | High (official versioned HTTP contract, HPOS-safe) | Native | Rejected as sole mechanism (wasteful polling, delayed automations) |
| **B. Custom WordPress PHP Plugin** | PHP plugin hooks `woocommerce_new_order` / `profile_update` and pushes to CRM or reads `$wpdb`. | Real-time | Risk of blocking checkout if synchronous; requires Action Scheduler | Low (tightly coupled to WP/PHP versions & plugin conflicts) | Requires custom PHP CLI/endpoint | Rejected (checkout risk, dual-language ops, fragile upgrades) |
| **C. Webhooks Only** | WooCommerce fires HTTP POST events (`order.created`, `order.updated`, `customer.*`) signed via HMAC-SHA256. | Near real-time | Low (WP Action Scheduler delivers async) | High | Poor (no history backfill; missed deliveries during downtime) | Rejected as sole mechanism |
| **D. Hybrid: REST API v3 + Signed Webhooks (Selected)** | **Paginated REST v3** for initial backfill, push-backs, & nightly reconciliation + **HMAC Webhooks** for real-time ingestion. | Near real-time + self-healing | Zero | High (official REST v3 + standard webhooks, HPOS-compatible) | Built-in via paginated backfill & nightly delta reconciliation | **Selected** |

**Decision:** Adopt **Option D (Hybrid REST API v3 + HMAC-SHA256 Webhooks)**. It decouples the CRM completely from WordPress runtime stability, supports WooCommerce HPOS out of the box, enables real-time automation triggers via webhooks, and guarantees zero silent data loss via paginated REST backfill and nightly reconciliation. See [ADR-0001](./adr/0001-woocommerce-hybrid-rest-webhooks.md).

---

## 2. Scope & Assumptions

### In-Scope (MVP + Full Target)
- **WooCommerce Sync Engine:** Paginated initial backfill, HMAC-SHA256 raw-body verified webhooks, idempotency keys, transactional Outbox + BullMQ async workers with `PENDING` orphan recovery, dead-letter queue (DLQ) with UI inspection/replay, outbound order status/note push-back with canonical-hash loop prevention, nightly reconciliation.
- **Customer Data Management:** Customer list with search/filters, Customer 360 profile (orders, LTV, deterministic RFM score, unified timeline), tags, notes, schema-validated custom fields, rule-based segments, duplicate detection & merge, CSV import/export, GDPR export & deep PII anonymization.
- **Order Tracking:** Orders list with filters/search, order state-machine timeline (including soft-deleted `deleted` orders), refunds, shipment/tracking notes, push status updates back to WooCommerce, sync health & DLQ dashboard.
- **Communication Workflows:** Template editor with escaped variables & CRLF header sanitization (Factory pattern), automation engine (`Trigger -> Condition -> Delay -> Action`) for first purchase thank-you, order shipped, 60-day win-back, and review request; signed two-step unsubscribe & consent history; sanitized per-customer communication log; Mailpit SMTP delivery locally.
- **Analytics:** Revenue trends, repeat-purchase rate, monthly cohort retention (anchored to first qualifying order month), segment sizes.
- **Agentic AI:** Customer Insight Agent, Outreach Agent (draft persisted for human-in-the-loop approval before send), Segment Agent (NL to Zod AST-allowlisted rule JSON), all running behind an `LlmPort` with Anthropic tool-use + deterministic Mock adapter + prompt-injection delimiters + full tool-call audit logs.
- **Auth & RBAC:** Email/password login (`admin`, `agent` roles) with `HttpOnly` JWT cookies, logout, login rate limiting, same-origin proxy / CSRF protection, and fail-fast secret validation.

### Out-of-Scope (v1)
- Multi-tenant / multi-store UI management (schema uses `storeId` composite unique constraints so v2 scales cleanly, while v1 operates on one configured store).
- Live payment processing, tax calculation, or inventory editing inside the CRM (WooCommerce remains system of record for catalog/checkout).
- Real SMS/WhatsApp/Push provider billing integrations (Strategy port `NotificationSender` defines the interface; Email/SMTP is implemented in v1).
- Custom WordPress/PHP business plugins inside WooCommerce (only standard REST API keys, Webhooks, and a tiny dev-only Docker `mu-plugin` allowing internal HTTP webhook delivery to `http://api:4000` are used).

### Key Assumptions
Full assumptions are documented in [ASSUMPTIONS.md](./ASSUMPTIONS.md). Highlights: guest orders (`customer_id = 0`) resolve by normalized email (and empty-email guests are quarantined per order); only non-deleted `processing`/`completed` orders count toward LTV/RFM (`sum(totalCents - refundedCents)`); monetary amounts use integer minor units (`cents`) + ISO currency; Docker runs the full local stack while unit/contract tests run natively in Node without Docker.

---

## 3. System Architecture (Hexagonal + Event-Driven)

The backend strictly enforces **Hexagonal Architecture (Ports & Adapters)** across four concentric layers:
- `domain/`: Pure TypeScript entities, value objects, order **State Machine**, RFM calculator, segment **Strategy** evaluators, domain events — **zero framework/ORM imports**.
- `application/`: Use-case services, inbound/outbound ports (`WooCommercePort`, `CustomerRepository`, `OrderRepository`, `NotificationSender`, `LlmPort`, `EventBus`), **Factory** for template rendering, **Observer** handlers dispatching automations, Outbox processor.
- `infrastructure/`: NestJS DI wiring, Prisma repositories, WooCommerce REST v3 **Adapter**, BullMQ/Redis workers, Nodemailer/Mailpit SMTP **Strategy**, Anthropic & Mock LLM adapters.
- `interfaces/`: NestJS REST controllers, raw-body Webhook receiver, Zod validation pipes, RBAC guards, Next.js App Router frontend (with same-origin `/api/proxy` forwarding cookies safely).

```mermaid
flowchart LR
    subgraph External["External Systems"]
        WOO["WooCommerce Store<br/>(WP + REST v3 + Webhooks)"]
        SMTP["Mailpit / SMTP Server"]
        LLM["Anthropic Claude API<br/>(or MockLlmAdapter)"]
    end

    subgraph Interfaces["Interfaces Layer"]
        WEB["Next.js Web App<br/>(Tailwind + shadcn/ui + TanStack Query)"]
        API["NestJS REST Controllers<br/>(RBAC + Zod Pipes)"]
        WH["Webhook Endpoint<br/>(Raw Body + HMAC-SHA256)"]
    end

    subgraph Application["Application Layer (Ports & Use Cases)"]
        SYNC_UC["Sync & Reconciliation<br/>Use Cases"]
        CRM_UC["Customer 360, Merge,<br/>Segments, GDPR Use Cases"]
        ORD_UC["Order Lifecycle &<br/>Push-Back Use Cases"]
        AUTO_UC["Automation Engine<br/>(Observer + Factory)"]
        AI_UC["AI Agents<br/>(Insight / Outreach / Segment)"]
    end

    subgraph Domain["Domain Layer (Pure TS)"]
        ENT["Entities & VOs<br/>(Customer, Order, RFM, SegmentRule)"]
        SM["Order State Machine"]
        EV["Domain Events"]
    end

    subgraph Infrastructure["Infrastructure Layer (Adapters)"]
        PRISMA["Prisma Repositories<br/>(PostgreSQL + Outbox)"]
        BULL["BullMQ Workers<br/>(Redis Queues + DLQ)"]
        WOO_AD["WooCommerceAdapter<br/>(HTTP + Retries)"]
        MAIL_AD["EmailSenderStrategy"]
        LLM_AD["AnthropicLlmAdapter /<br/>MockLlmAdapter"]
    end

    WEB <-->|HTTPS / JSON| API
    WOO -->|POST Webhook + HMAC| WH
    WH -->|Verify & Idempotency Key| PRISMA
    WH -->|Enqueue| BULL
    BULL --> SYNC_UC
    BULL --> AUTO_UC
    API --> CRM_UC
    API --> ORD_UC
    API --> AI_UC
    SYNC_UC --> ENT
    ORD_UC --> SM
    CRM_UC --> ENT
    ENT --> EV
    EV -->|"Outbox -> Observer"| AUTO_UC
    SYNC_UC --> WOO_AD
    ORD_UC --> WOO_AD
    WOO_AD <-->|REST v3| WOO
    AUTO_UC --> MAIL_AD
    MAIL_AD -->|SMTP| SMTP
    AI_UC --> LLM_AD
    LLM_AD <-->|Tool Use| LLM
    CRM_UC --> PRISMA
    ORD_UC --> PRISMA
    AI_UC --> PRISMA
```

---

## 4. Data Model (Entity-Relationship Diagram)

All external WooCommerce identifiers and customer emails use composite uniqueness scoped by `storeId` (`UNIQUE(storeId, wooCustomerId)`, `UNIQUE(storeId, email)`, `UNIQUE(storeId, wooOrderId)`).

```mermaid
erDiagram
    User ||--o{ Note : authors
    User ||--o{ AgentAuditLog : triggers
    User ||--o{ CommunicationLog : approves
    User ||--o{ ConsentHistory : records

    Customer ||--o{ Order : places
    Customer ||--o{ CustomerTag : has
    Tag ||--o{ CustomerTag : applied_to
    Customer ||--o{ Note : has
    CustomFieldDefinition ||--o{ CustomFieldValue : defines
    Customer ||--o{ CustomFieldValue : has
    Customer ||--o{ CommunicationLog : receives
    Customer ||--o{ AutomationRun : enrolled_in
    Customer ||--o{ ConsentHistory : records

    Order ||--o{ OrderItem : contains
    Order ||--o{ Refund : has
    Order ||--o{ Shipment : has
    Order ||--o{ OrderStatusHistory : tracks

    AutomationRule ||--o{ AutomationRun : executes
    Template ||--o{ AutomationRule : uses
    Template ||--o{ CommunicationLog : renders

    User {
        uuid id PK
        string email UK
        string passwordHash
        string name
        string role
        datetime createdAt
    }

    Customer {
        uuid id PK
        string storeId
        int wooCustomerId "UNIQUE(storeId, wooCustomerId)"
        string email "nullable; UNIQUE(storeId, email)"
        string firstName
        string lastName
        string phone
        jsonb billingAddress
        jsonb shippingAddress
        int ltvCents
        int ordersCount
        int rfmRecency
        int rfmFrequency
        int rfmMonetary
        string rfmSegment
        boolean marketingConsent
        datetime unsubscribedAt
        datetime anonymizedAt
        uuid mergedIntoId FK "nullable"
    }

    Tag {
        uuid id PK
        string name UK
        string color
    }

    CustomerTag {
        uuid customerId PK, FK
        uuid tagId PK, FK
    }

    Note {
        uuid id PK
        uuid customerId FK
        uuid authorUserId FK
        text body
        datetime createdAt
    }

    CustomFieldDefinition {
        uuid id PK
        string key UK
        string label
        string fieldType
        jsonb optionsJson
    }

    CustomFieldValue {
        uuid id PK
        uuid customerId FK
        uuid definitionId FK
        jsonb valueJson
    }

    ConsentHistory {
        uuid id PK
        uuid customerId FK
        uuid actorUserId FK "nullable"
        string channel
        boolean consented
        string source
        datetime createdAt
    }

    Order {
        uuid id PK
        string storeId
        int wooOrderId "UNIQUE(storeId, wooOrderId)"
        string orderNumber
        uuid customerId FK
        string status
        string wooSyncStatus
        string currency
        int totalCents
        int refundedCents
        datetime wooCreatedAt
        datetime wooUpdatedAt
        datetime deletedAt "nullable"
        string canonicalHash
    }

    OrderItem {
        uuid id PK
        uuid orderId FK
        int wooProductId
        string sku
        string name
        int quantity
        int totalCents
    }

    Refund {
        uuid id PK
        uuid orderId FK
        int wooRefundId
        int amountCents
        string reason
        datetime createdAt
    }

    Shipment {
        uuid id PK
        uuid orderId FK
        string carrier
        string trackingNumber
        string trackingUrl
        datetime shippedAt
    }

    OrderStatusHistory {
        uuid id PK
        uuid orderId FK
        string fromStatus
        string toStatus
        string source
        datetime changedAt
    }

    SyncCursor {
        string id PK "e.g. storeId:resource"
        string storeId
        string resource
        int lastPage
        datetime lastSyncedAt
        datetime lastReconcileAt
        string status
    }

    WebhookInbox {
        uuid id PK
        string deliveryId UK
        string topic
        string resourceId
        string status "PENDING|ENQUEUE_FAILED|PROCESSED|FAILED"
        int attempts
        jsonb payload
        string errorMessage
        datetime createdAt
        datetime processedAt
    }

    OutboxEvent {
        uuid id PK
        string aggregateType
        string aggregateId
        string eventType
        jsonb payload
        string idempotencyKey UK
        string status
        int attempts
        datetime publishedAt
    }

    DeadLetterEvent {
        uuid id PK
        string source
        string topicOrJob
        string idempotencyKey
        jsonb payload
        string errorMessage
        string stackTrace
        string status "OPEN|REPLAYED|DISMISSED"
        int replayCount
        datetime replayedAt
    }

    Template {
        uuid id PK
        string name UK
        string channel
        string subject
        text bodyHtml
        datetime updatedAt
    }

    AutomationRule {
        uuid id PK
        string name
        string triggerEvent
        jsonb conditionJson
        int delayMinutes
        uuid templateId FK
        boolean isActive
    }

    AutomationRun {
        uuid id PK
        uuid ruleId FK
        uuid customerId FK
        string triggerEntityId
        string idempotencyKey UK
        string status "PENDING|SENT|SKIPPED|CANCELLED|FAILED"
        datetime scheduledFor
        datetime executedAt
    }

    CommunicationLog {
        uuid id PK
        uuid customerId FK
        uuid templateId FK "nullable"
        uuid automationRunId FK "nullable"
        string channel
        string direction
        string subject
        text bodyHtml
        string status "DRAFT|QUEUED|SENT|FAILED"
        string providerMessageId
        uuid approvedByUserId FK "nullable"
        datetime sentAt
    }

    Segment {
        uuid id PK
        string name
        text description
        jsonb rulesJson
        boolean generatedByAi
    }

    AgentAuditLog {
        uuid id PK
        uuid userId FK
        string agentType
        uuid customerId "nullable"
        jsonb inputJson
        jsonb toolCallsJson
        jsonb outputJson
        string status
        int latencyMs
    }
```

---

## 5. Sync Strategy & Reliability Guarantees

1. **Initial Paginated Backfill:**
   - Triggered manually by an `admin` or on bootstrap (`POST /api/v1/sync/backfill`).
   - Fetches `/wp-json/wc/v3/customers` and `/wp-json/wc/v3/orders` with `per_page=100`, `orderby=id`, `order=asc`, iterating `1..X-WP-TotalPages` with a rate-limit-aware BullMQ job and persisting a `SyncCursor` checkpoint after each page so partial failures resume cleanly.
2. **Real-Time Webhook Ingestion & Enqueue Atomicity:**
   - Endpoint `POST /api/v1/webhooks/woocommerce` reads the unparsed **raw body buffer** and verifies `X-WC-Webhook-Signature` against `Base64(HMAC-SHA256(WOO_WEBHOOK_SECRET, rawBody))`, checking decoded buffer lengths before `crypto.timingSafeEqual` (so mismatched lengths return `401` rather than throwing `RangeError`).
   - WooCommerce webhook-creation test pings (`webhook_id=...` form/JSON without a resource payload) are validated and acknowledged cleanly with `200 OK` without inserting malformed rows.
   - Computes idempotency key from `X-WC-Webhook-Delivery-ID` (or fallback SHA-256 of `topic + resource_id + date_modified_gmt`), inserts into `WebhookInbox` (`UNIQUE(deliveryId)`, status `PENDING`), and enqueues a BullMQ job. If `queue.add()` fails, the inbox row is updated to `ENQUEUE_FAILED` (or rolled back) and `500` is returned so WooCommerce retries; if `WebhookInbox` already has a `PENDING`/`PROCESSED` row, `200 OK { duplicate: true }` is returned. A periodic 60s sweeper re-enqueues any `PENDING` or `ENQUEUE_FAILED` rows older than 60s.
3. **Out-of-Order, Soft-Delete & Merged Customer Guards:**
   - Updates compare `wooUpdatedAt`: strictly older payloads (`incoming.wooUpdatedAt < existing.wooUpdatedAt`) are ignored; equal-second timestamps (due to WooCommerce's 1s `date_modified_gmt` resolution) evaluate the canonical domain diff.
   - `order.deleted` sets `Order.deletedAt` and transitions the state machine to `deleted`, triggering qualifying LTV/RFM recalculation.
   - Guest orders (`customer_id = 0`) use atomic `ON CONFLICT` email upserts; missing-email guests receive a per-order quarantined stub (`email: null`).
   - Sync upserts follow `mergedIntoId` chains to the surviving primary customer and skip PII re-hydration whenever `anonymizedAt !== null`.
4. **Outbound Push-Back & Echo-Loop Prevention:**
   - When a CRM user updates an order status or records a shipment tracking note (`customer_note: true` via `POST /orders/:id/notes`), the CRM persists the new state with `wooSyncStatus = SYNCING` and runs the outbound `WooCommerceAdapter` call (updating `wooSyncStatus` to `SYNCED` or `FAILED` for retry/UI feedback).
   - Echo-loop prevention computes `canonicalHash` over normalized domain fields (`status`, `totalCents`, `refundedCents`, `lineItems`, `billing`, `shipping`) rather than raw HTTP responses or blind time windows: incoming webhooks with an unchanged `canonicalHash` are acknowledged as no-ops (no duplicate `OrderStatusHistory` or re-triggered automations), while genuine store edits made seconds later are always applied.
5. **Transactional Outbox, Automation Idempotency & Nightly Reconciliation:**
   - Domain mutations write an `OutboxEvent` inside the **same PostgreSQL transaction** as the entity update. A BullMQ outbox dispatcher publishes events to `Observer` handlers (`RfmService`, `AutomationEngine`).
   - `AutomationRun` enforces `UNIQUE(ruleId, customerId, triggerEntityId)` and delayed jobs (e.g., 60-day win-back) re-verify condition eligibility, `marketingConsent`, `unsubscribedAt === null`, and `anonymizedAt === null` at execution time.
   - Nightly BullMQ cron (`0 2 * * *`) reconciles deltas via `modified_after = lastReconcileAt - 15m`. Exhausted jobs move to `DeadLetterEvent` (`status: OPEN`) and replay via `POST /api/v1/sync/dlq/:id/replay` using a fresh BullMQ `jobId`.

---

## 6. API Surface (REST v1 + OpenAPI)

All endpoints except `/api/v1/health`, `/api/v1/auth/login`, `/api/v1/webhooks/woocommerce`, and `/api/v1/unsubscribe/:token` require an authenticated session (`admin` or `agent`). Browser requests proxy through Next.js same-origin `/api/proxy/*` (mitigating cross-origin CSRF), and `/api/v1/auth/login` is rate-limited. Static NestJS routes (e.g., `/customers/duplicates`, `/customers/export`) are registered before `/customers/:id`.

| Area | Endpoint | Method | Role | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| **Health & Auth** | `/api/v1/health` | `GET` | Public | Liveness/readiness check (DB + Redis) |
| | `/api/v1/auth/login` | `POST` | Public | Rate-limited login; sets `HttpOnly` JWT cookie / returns token |
| | `/api/v1/auth/logout` | `POST` | Any | Clears `HttpOnly` auth cookie |
| | `/api/v1/auth/me` | `GET` | Any | Current user profile & role |
| **Customers** | `/api/v1/customers` | `GET` | Any | Paginated list, search, tag/segment/RFM filters |
| | `/api/v1/customers/duplicates` | `GET` | Any | Detect duplicate candidates (email/phone/name) |
| | `/api/v1/customers/merge` | `POST` | Admin | Merge secondary customer into primary & neutralize stub |
| | `/api/v1/customers/import` | `POST` | Admin | CSV import with Zod row validation & error report |
| | `/api/v1/customers/export` | `GET` | Admin | Bulk CSV export (filterable; admin-only for PII control) |
| | `/api/v1/customers/:id` | `GET` | Any | Customer 360 (orders, LTV, RFM, timeline, tags, notes, fields) |
| | `/api/v1/customers/:id` | `PATCH` | Any | Update custom fields & tags (`unsubscribedAt` is immutable here) |
| | `/api/v1/customers/:id/consent` | `POST` | Any | Explicit audited marketing consent change -> `ConsentHistory` |
| | `/api/v1/customers/:id/notes` | `POST` | Any | Add internal CRM note |
| | `/api/v1/customers/:id/communications` | `GET` | Any | Per-customer communication logs & AI outreach drafts |
| | `/api/v1/customers/:id/gdpr-export` | `GET` | Admin | Machine-readable PII + history JSON bundle |
| | `/api/v1/customers/:id/gdpr-delete` | `POST` | Admin | Deep PII anonymization + cancel pending jobs + audit log |
| **Tags & Fields** | `/api/v1/tags` | `GET, POST, DELETE` | Any / Admin | List/assign tags (`DELETE` Admin) |
| | `/api/v1/custom-fields` | `GET, POST` | Any / Admin | Manage custom field schema definitions (`POST` Admin) |
| **Orders** | `/api/v1/orders` | `GET` | Any | Paginated list with status/date/customer filters |
| | `/api/v1/orders/:id` | `GET` | Any | Order details, items, refunds, timeline, `wooSyncStatus` |
| | `/api/v1/orders/:id/status` | `PATCH` | Any | Transition status via State Machine + push to Woo |
| | `/api/v1/orders/:id/shipments` | `POST` | Any | Record carrier/tracking + push Woo `customer_note: true` |
| **Sync & DLQ** | `/api/v1/webhooks/woocommerce` | `POST` | HMAC | Signed WooCommerce webhook receiver (raw body) |
| | `/api/v1/sync/status` | `GET` | Any | Backfill/reconciliation cursors, queue depths, health |
| | `/api/v1/sync/backfill` | `POST` | Admin | Trigger full paginated Woo backfill |
| | `/api/v1/sync/reconcile` | `POST` | Admin | Trigger delta reconciliation immediately |
| | `/api/v1/sync/dlq` | `GET` | Any | List `OPEN`/`REPLAYED` dead-letter events |
| | `/api/v1/sync/dlq/:id/replay` | `POST` | Admin | Re-enqueue dead-letter event with fresh BullMQ `jobId` |
| **Comms** | `/api/v1/templates` | `GET` / `POST, PATCH` | Any / Admin | List templates (`Any`), create/edit templates (`Admin`) |
| | `/api/v1/automations` | `GET, POST, PATCH` | Admin | Manage trigger -> condition -> delay -> action rules |
| | `/api/v1/communications/drafts/:id` | `PATCH` | Any | Edit an AI-generated `DRAFT` communication before approval |
| | `/api/v1/communications/send` | `POST` | Any | Send human-approved draft or manual email via SMTP |
| | `/api/v1/unsubscribe/:token` | `GET` / `POST` | Signed | `GET` renders confirmation (read-only); `POST` mutates + RFC 8058 |
| **Segments** | `/api/v1/segments` | `GET, POST, PATCH, DELETE` | Any | Manage rule-based segments |
| | `/api/v1/segments/preview` | `POST` | Any | Evaluate draft rule JSON and return matching count/sample |
| | `/api/v1/segments/:id/customers` | `GET` | Any | Paginated customers matching saved segment |
| **Analytics** | `/api/v1/analytics/overview` | `GET` | Any | `?from=&to=` revenue, repeat-purchase, monthly cohorts (first qualifying order), segment sizes |
| **AI Agents** | `/api/v1/ai/customers/:id/insights` | `POST` | Any | Run Customer Insight Agent (blocked if `anonymizedAt != null`) |
| | `/api/v1/ai/customers/:id/outreach-draft` | `POST` | Any | Run Outreach Agent (creates `DRAFT` for HITL approval) |
| | `/api/v1/ai/segments/parse` | `POST` | Any | Run Segment Agent (NL -> Zod AST allowlist JSON) |
| | `/api/v1/ai/audit-logs` | `GET` | Admin | Inspect agent tool calls, schemas, latencies |

---

## 7. Prioritised Backlog & Milestones (Vertical Slices)

**Guiding Rule:** Slices 0–3 constitute the **Demoable MVP**. Even if time runs out before Slices 4–7, the system can sync real WooCommerce data, display Customer 360 & Order timelines, and automatically send/log emails in Mailpit. See full checklist in [BACKLOG.md](./BACKLOG.md).

| Priority | Slice | Scope & Deliverables | Acceptance Criteria |
| :--- | :--- | :--- | :--- |
| **P0 (MVP)** | **Slice 0: Foundation & Local Infra** | Monorepo (`apps/api`, `apps/web`), `docker-compose.yml` (WordPress + WooCommerce + MariaDB + WP-CLI seed + dev HTTP webhook `mu-plugin`, Postgres, Redis, Mailpit), Prisma base schema, ESLint/Prettier, CI, `.env.example` + startup env validation. | `docker compose up` boots seeded Woo store; CI lint/typecheck/unit pass. |
| **P0 (MVP)** | **Slice 1: Woo Sync Engine** | Hexagonal `WooCommerceAdapter`, paginated backfill, HMAC raw-body webhook receiver (length-safe + ping handling), `WebhookInbox` + `PENDING` sweeper, Outbox + BullMQ workers, `order.deleted`, DLQ, contract tests with recorded Woo fixtures. | Backfill imports seeded customers/orders; duplicate webhook is a no-op; invalid HMAC returns `401`. |
| **P0 (MVP)** | **Slice 2: Auth, Customer 360 & Order UI** | `HttpOnly` JWT RBAC (`admin`, `agent`, logout, rate limit, proxy CSRF), Customer list + 360 (orders, qualifying LTV, RFM, timeline), Order list + state-machine timeline + push status/tracking back to Woo with `canonicalHash` loop guard. | Agent logs in, views Customer 360, updates order status, change appears in WooCommerce. |
| **P0 (MVP)** | **Slice 3: Comms & First Automation** | Template Factory (HTML-escaped vars + CRLF-stripped subjects), Automation engine (`Trigger -> Condition -> Delay -> Action`) with `AutomationRun` idempotency, Mailpit SMTP Strategy, two-step signed unsubscribe, first-purchase & shipped rules, sanitized Comm Log UI. | New order webhook triggers email logged in CRM and visible in Mailpit inbox. |
| **P1** | **Slice 4: Segments, CRM Ops & GDPR** | Rule-based segment builder + Strategy evaluators, tags/notes/custom fields, duplicate detection & merge (stub neutralization), admin CSV import/export, deep GDPR anonymize/export, 60-day win-back & review request rules. | Merging two customers consolidates orders/LTV; GDPR delete scrubs PII across tables/logs while preserving revenue totals. |
| **P1** | **Slice 5: Agentic AI Suite** | `LlmPort` + `AnthropicLlmAdapter` + deterministic `MockLlmAdapter`, read-only tools, prompt-injection delimiters, AST-allowlisted Segment Agent, HITL Outreach `DRAFT` -> edit -> send flow, `AgentAuditLog`. | Insight, Outreach (draft -> human approve -> Mailpit), and Segment agents pass deterministic unit & integration tests. |
| **P2** | **Slice 6: Analytics, Sync Health & Polish** | Revenue & repeat-purchase metrics, monthly cohort retention matrix, segment size breakdown, Sync Health & DLQ replay UI, WCAG accessibility pass. | Dashboard renders live cohorts; admin can replay a failed DLQ webhook from UI. |
| **P2** | **Slice 7: E2E, Deployment & Final Docs** | Playwright E2E (`webhook -> customer 360 -> automation -> email logged`), OpenAPI spec export, `RUNBOOK.md`, `README.md`, `VIDEO_PROCESS_SCRIPT.md`, `SUBMISSION.md`. | Full Playwright suite & >80% domain/application coverage green in CI. |

---

## 8. Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
| :--- | :--- | :--- | :--- |
| **Bidirectional update echo loop** (CRM updates Woo -> Woo fires `order.updated`) | High | High | Compare `canonicalHash` over normalized domain fields; unchanged canonical state is acknowledged without emitting events/history, while real store edits always apply. |
| **Out-of-order / duplicate WooCommerce webhooks** | High | Medium | `UNIQUE(deliveryId)` in `WebhookInbox` + `PENDING` orphan sweeper + `wooUpdatedAt` timestamp check (canonical diff tie-breaker on same-second updates). |
| **Guest orders (`customer_id = 0`) creating duplicates or blank-email collisions** | High | Medium | Atomic `ON CONFLICT` email upserts; empty-email orders get a quarantined per-order stub; merge resolves `mergedIntoId` chains and clears secondary stub keys. |
| **Docker WordPress blocking local container webhooks** | High | High | Mount a dev-only WordPress `mu-plugin` allowing internal Docker HTTP requests to `http://api:4000` (verified in Slice 0). |
| **GDPR delete leaving PII in webhook/audit logs or re-hydrating** | Medium | High | Deep-scrub `Note`, `CommunicationLog`, `AgentAuditLog`, and `WebhookInbox`/`Outbox`/`DLQ` payloads; cancel delayed jobs; guard sync/AI on `anonymizedAt === null`. |
| **Stored XSS, template CRLF injection, or LLM prompt injection** | Medium | High | Escape template vars, strip `\r\n` from subjects, sanitize `bodyHtml` before UI render, delimit untrusted data in prompts, AST-allowlist Segment Agent, and gate Outreach on HITL approval. |
| **Docker unavailable on a developer workstation** | Medium | Medium | Keep `domain/` and `application/` 100% pure + provide `MockWooCommerceAdapter` and `MockLlmAdapter` so unit/contract suites run natively in Node; run Testcontainers + Compose in CI. |

---

## 9. Test Strategy

| Layer | Tools | Scope & Target |
| :--- | :--- | :--- |
| **Unit Tests** | Vitest | Pure `domain/` & `application/` logic: Order State Machine transitions, RFM scoring, Segment rule evaluator, Template Factory escaping/CRLF checks, Automation condition matcher, Agent tool-use loop with `MockLlmAdapter`. **Target: >80% line & branch coverage.** |
| **Contract Tests** | Vitest + Recorded JSON Fixtures | `WooCommerceAdapter` & webhook payload parsers validated against recorded WooCommerce REST API v3 & webhook JSON fixtures (including guest orders, empty emails, refunds, `order.deleted`, HPOS payloads). |
| **Integration Tests** | Supertest + Testcontainers (Postgres + Redis) | NestJS controllers, HMAC raw-body length-safe verification, Prisma Outbox + `WebhookInbox` sweeper, BullMQ job execution & DLQ replay, Mailpit/SMTP capture, RBAC & CSRF enforcement. |
| **End-to-End Tests** | Playwright | Critical user journey: Login -> Receive signed WooCommerce `order.created` webhook -> Customer 360 appears with updated LTV/RFM -> Automation rule fires -> Email captured in Mailpit & logged in sanitized Timeline. |

---

## 10. Deployment Plan

1. **Local Development (Docker Compose):**
   - `docker compose up -d` starts `mariadb`, `wordpress` (auto-configured with WooCommerce + sample products/customers/orders + webhooks via `wp-cli` init container + dev-only HTTP webhook `mu-plugin`), `postgres`, `redis`, `mailpit`, `api`, and `web`.
2. **CI Pipeline (GitHub Actions):**
   - Jobs on every PR/push: `lint` -> `typecheck` -> `unit & contract tests (with coverage threshold)` -> `integration tests (Testcontainers)` -> `build` -> `Playwright E2E`.
3. **Production / Hackathon Demo Deployment:**
   - **Frontend (`apps/web`):** Vercel or containerized Next.js behind HTTPS (proxying `/api/proxy/*` to backend).
   - **Backend + Worker (`apps/api`):** Railway / Render / Fly.io running NestJS API + BullMQ worker against managed PostgreSQL and Redis with strict env secret validation at boot.
   - **WooCommerce Store:** Connected via HTTPS webhook URL (`https://<api-domain>/api/v1/webhooks/woocommerce`) and REST API v3 keys stored in platform secrets.
