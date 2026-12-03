# Phase 1 Video Script — Plan & Architecture (2:00)

- **Target Duration:** 2 minutes 00 seconds (~275–300 spoken words at natural pace)
- **Presenter:** Lead Engineer
- **Screen Visuals:** Split between `docs/IMPLEMENTATION_PLAN.md`, Mermaid diagrams, `docs/adr/`, and `AGENTS.md`

---

## [0:00 – 0:20] Hook & Problem Statement (20s)
**Visual:** Title slide + quick look at a raw WooCommerce Admin orders screen.
**Narration:**
> "WooCommerce is great at running a storefront, but terrible at customer relationships. Customer data is fragmented across guest checkouts and order metadata, there is no RFM scoring, no automated win-back workflows, and no unified communication log. We are building **CRM-for-WooCommerce**: a decoupled, production-grade CRM that syncs seamlessly with WooCommerce without ever slowing down checkout."

## [0:20 – 0:45] Integration Approach (25s)
**Visual:** Scroll to Section 1 comparison table in `docs/IMPLEMENTATION_PLAN.md` and `ADR-0001`.
**Narration:**
> "First, we evaluated REST polling, a custom WordPress PHP plugin, and webhooks. A PHP plugin risks blocking checkout and couples us to WordPress internals; polling alone is too slow for real-time workflows. So we chose a **Hybrid REST API v3 + HMAC-SHA256 Signed Webhooks** architecture: paginated REST v3 handles initial backfill and nightly reconciliation, while raw-body HMAC-verified webhooks drive real-time updates into an idempotent inbox and BullMQ job queue—with a dead-letter UI for safe replays."

## [0:45 – 1:15] Architecture & Patterns (30s)
**Visual:** Zoom into the Mermaid Hexagonal Architecture diagram and ERD in `docs/IMPLEMENTATION_PLAN.md`.
**Narration:**
> "To keep codebase quality and testability high, the NestJS + PostgreSQL backend follows **Hexagonal Architecture**: pure TypeScript domain logic at the core, isolated from Prisma, Redis, and WooCommerce adapters. We deliberately apply named patterns: an **Order State Machine**, **Repository** and **Adapter** ports, **Strategy** for segmentation and channel senders, a **Factory** for message templates, and a **Transactional Outbox** feeding **Observer** automation rules. On top of that sit three **Agentic AI** assistants—Customer Insight, Outreach with human-in-the-loop approval, and a natural-language Segment builder—backed by an LLM port with a deterministic mock adapter for CI."

## [1:15 – 1:40] Scope & Prioritised Backlog (25s)
**Visual:** Show `docs/BACKLOG.md` highlighting MVP Slices 0–3 vs Slices 4–7.
**Narration:**
> "We structured execution into eight vertical slices. Slices 0 through 3 form our strict **MVP**: Dockerized seeded WooCommerce + Mailpit, bidirectional sync, Customer 360 and Order timelines, and our first automated email workflow. Slices 4 through 7 layer on segmentation, duplicate merging, GDPR anonymization, Agentic AI, cohort analytics, and Playwright end-to-end tests."

## [1:40 – 2:00] Visible AI Workflow & Sign-Off (20s)
**Visual:** Show `AGENTS.md` (6 subagent roles) and `docs/AI_USAGE.md`.
**Narration:**
> "Finally, AI usage is built right into our engineering process. We separated work across six explicit AI roles in `AGENTS.md`—Planner, Architect, Implementer, Test-Writer, Reviewer, and Doc-Writer—with mandatory post-module security/edge-case reviews and transparent logging in `docs/AI_USAGE.md`. With the plan approved, we're ready to build Slice 0."
