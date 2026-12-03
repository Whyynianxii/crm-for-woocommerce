# ADR-0004: Agentic AI Architecture — Tool-Use Port, Schema Validation, Mock Adapter, and HITL Approval

- **Status:** Accepted
- **Date:** 2026-12-03
- **AI-Role:** Architect

## Context

The CRM includes three in-product AI agents:
1. **Customer Insight Agent:** Summarizes a customer and recommends next-best actions using live CRM tools.
2. **Outreach Agent:** Drafts a personalized email for a specific customer.
3. **Segment Agent:** Translates a natural-language query into a validated structured segment rule.

Calling an external LLM directly inside controllers risks non-deterministic tests, prompt-injection side effects, malformed JSON breaking the UI, and unauthorized outbound customer emails.

## Decision

1. **Port & Adapters (`LlmPort`):** All agents execute a bounded tool-use loop (`maxSteps = 5`) against an `LlmPort` interface implemented by:
   - `AnthropicLlmAdapter` (using `@anthropic-ai/sdk` tool use) when `LLM_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` is configured.
   - `MockLlmAdapter` (deterministic scripted tool calls + responses) for unit tests, CI, and offline demos.
2. **Read-Only Tool Sandboxing & Prompt/AST Hardening:** Agent tools (`get_customer`, `get_orders`, `get_communications`) are strictly read-only, scoped to the requested customer/tenant context, and blocked if `anonymizedAt !== null`. Untrusted CRM fields are delimited in prompts to resist prompt injection, and the Segment Agent outputs a strict Zod-validated AST allowlist (never raw SQL or arbitrary Prisma filters).
3. **Zod Output Validation & Audit Log:** Every final agent output is validated with a strict Zod schema (retrying once on validation error) and persisted to `AgentAuditLog` with inputs, tool call trace, latency, and status.
4. **Human-in-the-Loop (HITL) for Sends:** The Outreach Agent can **never** send an email directly. It persists a `CommunicationLog` (`status: DRAFT`) that a human (`admin` or `agent`) explicitly reviews, optionally edits via `PATCH /api/v1/communications/drafts/:id`, and sends via `POST /api/v1/communications/send` (with sanitized HTML rendering in the UI).

## Alternatives Considered

- **Autonomous Agent Sending Emails:** Unacceptable risk of hallucinated discounts, wrong recipient context, or compliance violations.
- **Direct OpenAI/Anthropic calls without a Port:** Makes CI tests flaky or dependent on paid API keys.

## Consequences

- **Positive:** 100% deterministic CI/E2E testing via `MockLlmAdapter`; auditable tool traces for judges and compliance; safe human-gated outreach.
- **Negative:** Requires keeping `MockLlmAdapter` fixtures aligned with real Anthropic tool schemas (enforced by shared Zod tool definitions).
