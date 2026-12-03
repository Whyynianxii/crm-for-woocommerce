# Phase 2 Video Script — Process, Architecture & Live Demo (2:00)

- **Target Duration:** 2 minutes 00 seconds (~280–300 spoken words)
- **Presenter:** Lead Engineer
- **Visuals:** `AGENTS.md` + `docs/AI_USAGE.md` -> Vitest/Playwright terminal -> Live Next.js UI + Mailpit/Comm Log

---

## [0:00 – 0:25] How We Built It with Visible AI Roles (25s)
**Visual:** Show `AGENTS.md`, `git log --format="%h %s %b"` with `AI-Role:` trailers, and `docs/AI_USAGE.md`.
**Narration:**
> "We built **CRM-for-WooCommerce** using six explicit AI roles in `AGENTS.md`—Planner, Architect, Implementer, Test-Writer, Reviewer, and Doc-Writer. Every commit carries an `AI-Role` trailer, and `docs/AI_USAGE.md` transparently documents what AI generated and what our independent Reviewer pass caught—including an email-prefetch `GET` unsubscribe bug, incomplete GDPR payload scrubbing, and a Docker WordPress SSRF quirk—before we wrote a line of code."

## [0:25 – 0:55] Hexagonal Codebase & Test Suite Passing (30s)
**Visual:** Quick folder tour (`domain/`, `application/`, `infrastructure/`, `interfaces/`) then run `npm run test:coverage`, `npm run test:contract`, `npm run test:integration`, and `npm run test:e2e`.
**Narration:**
> "Our NestJS backend strictly follows Hexagonal Architecture. Pure TypeScript domain services—our Order State Machine, RFM Strategy, and AST Segment Evaluator—have zero framework imports, giving us over 95% line coverage on `domain/` and `application/` layers. We also run recorded-fixture WooCommerce contract tests, NestJS Supertest RBAC and webhook integration tests, and a full Playwright end-to-end suite."

## [0:55 – 1:35] Live Demo: Webhook -> Customer 360 -> Automation -> Order Tracking (40s)
**Visual:** Send signed `order.created` webhook -> refresh `/customers` -> open Customer 360 -> show LTV, RFM badge, Order timeline, and **First Purchase Thank-You** email in Communication Log -> open Order Detail and add shipment tracking.
**Narration:**
> "Here is the live flow. When WooCommerce fires a signed `order.created` webhook, our raw-body HMAC guard verifies the signature, deduplicates by delivery ID, updates Customer 360 LTV and RFM scores, and publishes an `order.completed` event via our Transactional Outbox. Immediately, our Observer automation engine renders the template through `MessageTemplateFactory` and logs the Welcome email. In Order Tracking, adding a shipment pushes a customer note back to WooCommerce without triggering an echo loop."

## [1:35 – 2:00] Agentic AI with Human-in-the-Loop & Sync Health (25s)
**Visual:** Click **Run Insight Agent** and **Draft Outreach Email** -> edit/approve -> click **Approve & Send Email**, then show `/segments` (AI Segment Agent) and `/sync-health` (DLQ).
**Narration:**
> "Finally, our Agentic AI suite runs behind an `LlmPort` with a deterministic mock adapter for CI. The Customer Insight Agent calls read-only tools to surface next-best actions, the Outreach Agent drafts personalized emails gated by human approval, and the Segment Agent compiles natural language into Zod-validated rules—all backed by tool-call audit logs and our Sync Health Dead-Letter Queue. Thank you!"
