# AI Usage Log (`docs/AI_USAGE.md`)

This log transparently tracks how AI assistants and subagent roles were used at each milestone of **CRM-for-WooCommerce**, including what was generated, what the human/lead engineer verified or corrected, and concrete lessons learned.

---

## Phase 1 — Planning, Architecture & Review

### Step 1.1: WooCommerce Integration Research & Implementation Plan (`AI-Role: Planner`)
- **Prompt / Intent:** Evaluate WooCommerce integration options (REST API v3 polling vs. Custom WordPress PHP Plugin vs. Webhooks vs. Hybrid), define MVP vs. full scope, Mermaid architecture & ERD, sync strategy, API surface, risks, test strategy, and deployment plan.
- **What AI Produced:**
  - Verified WooCommerce REST API v3 pagination headers (`X-WP-Total`, `X-WP-TotalPages`, `Link`) and HMAC-SHA256 webhook signature details (`X-WC-Webhook-Signature` over raw request body) via web search.
  - Drafted `AGENTS.md`, `docs/ASSUMPTIONS.md`, `docs/IMPLEMENTATION_PLAN.md`, and `docs/BACKLOG.md` organized into 8 vertical slices with Slices 0–3 as a strict demoable MVP.
- **What Was Verified / Corrected:**
  - Verified local host environment (`Node v24.21.0`, `npm 11.19.0`, Git via GitHub Desktop, and absence of Docker CLI on the local workstation) and documented the native Node vs. CI/Docker split in `docs/ASSUMPTIONS.md`.
- **What Was Learned:** Separating Slices 0–3 as a hard MVP cutoff keeps every required pillar (Woo sync, Customer 360/Orders, Mailpit automation) demoable early without blocking on analytics or AI agents.

### Step 1.2: Architecture Decision Records & Video Plan Script (`AI-Role: Architect`, `AI-Role: Doc-Writer`)
- **Prompt / Intent:** Author 6 ADRs covering WooCommerce integration, Hexagonal Architecture + tactical patterns, PostgreSQL/Prisma + Redis/BullMQ, Agentic AI (`LlmPort` + HITL + deterministic `MockLlmAdapter`), Next.js + RBAC auth, and Testing/Docker infrastructure, plus a timestamped 2-minute `VIDEO_PLAN_SCRIPT.md`.
- **What AI Produced:**
  - `docs/adr/0001` through `0006` and `docs/VIDEO_PLAN_SCRIPT.md`.
- **What Was Verified / Corrected:** Ensured all 7 required named patterns (Adapter, Repository, Strategy, Observer, Outbox + idempotency, Factory, State Machine) map explicitly to `domain/`, `application/`, `infrastructure/`, and `interfaces/` layers.
- **What Was Learned:** Keeping ADRs short and decision-focused forces explicit trade-offs (e.g., why `MockLlmAdapter` must share the exact same Zod schemas and tool-use loop as `AnthropicLlmAdapter`).

### Step 1.3: Independent Phase 1 Audit (`AI-Role: Reviewer`)
- **Prompt / Intent:** Run a fresh-context `reviewer` subagent across all Phase 1 planning docs to catch security flaws, distributed-systems edge cases, and ERD/API inconsistencies before writing code.
- **What AI Produced (Mistakes Caught!):**
  The Reviewer subagent uncovered **4 Blockers, 6 Majors, and 6 Minors** in the initial Phase 1 draft:
  1. **Unsubscribe IDOR & Email-Prefetch Mutation (Blocker B1):** The initial API surface allowed `GET /api/v1/unsubscribe/:token` to mutate state and lacked an HMAC-signed token spec. Email security scanners prefetching `GET` links would have silently unsubscribed users.
  2. **Incomplete GDPR Anonymization & Re-Hydration Risk (Blocker B2):** Initial `ASSUMPTIONS.md` #9 scrubbed `Customer` fields and communication bodies, but missed `CommunicationLog.subject`, `Note.body`, `AgentAuditLog`, and `WebhookInbox`/`OutboxEvent`/`DeadLetterEvent` JSON payloads—and left `wooCustomerId` intact, which would re-hydrate PII on the next webhook.
  3. **WebhookInbox + BullMQ Enqueue Race (Blocker B3):** Inserting `WebhookInbox` (`UNIQUE(deliveryId)`) before `queue.add()` without a rollback/`ENQUEUE_FAILED` path + `PENDING` orphan sweeper could silently drop events if Redis errored.
  4. **Docker WordPress SSRF Guard Blocking Local Webhooks (Blocker B4):** WordPress's `wp_safe_remote_post()` blocks `http://api:4000` inside Docker unless a dev-only `mu-plugin` permits internal Docker HTTP delivery.
  5. **Echo-Loop Blind Time Window & Missing/Inconsistent Details (Majors M1–M6, Minors 1–6):** Blind `suppressSyncUntil` could drop genuine store edits made seconds after CRM push-back (replaced with `canonicalHash` comparison over normalized domain fields); `order.deleted` lacked `Order.deletedAt`; `GET /customers/export` allowed `agent` bulk PII export; `/auth/logout` and same-origin proxy CSRF protection were missing; `SyncCursor` and several ERD attribute blocks were omitted; `timingSafeEqual` lacked a pre-check for buffer length mismatch; Mermaid edge label `|Outbox -> Observer|` needed quoting.
- **What Was Verified / Corrected:**
  - Updated `AGENTS.md`, `docs/ASSUMPTIONS.md`, `docs/IMPLEMENTATION_PLAN.md`, `docs/BACKLOG.md`, and ADRs `0001`, `0003`, `0004`, `0005`, `0006` to resolve every single Blocker, Major, and Minor finding.
- **What Was Learned:** Running a dedicated `Reviewer` subagent pass on planning docs *before* coding caught subtle security and distributed-sync defects (especially GDPR payload scrubbing, email-prefetch `GET` mutations, and WordPress `wp_safe_remote_post` Docker quirks) at near-zero cost.
