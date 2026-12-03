# ADR-0002: Hexagonal Architecture and Tactical Domain Patterns

- **Status:** Accepted
- **Date:** 2026-12-03
- **AI-Role:** Architect

## Context

The CRM combines external WooCommerce synchronization, complex order lifecycle rules, customer segmentation, multi-step communication automations, and AI tool-use agents. Coupling business rules directly to NestJS controllers, Prisma models, or external SDKs makes unit testing slow and creates fragile code.

## Decision

We will structure the backend (`apps/api/src`) using **Hexagonal Architecture (Ports & Adapters)** with four strict layers and explicit tactical patterns:

1. `domain/` — Framework-free TypeScript entities, value objects, and domain services:
   - **State Machine:** `OrderLifecycleStateMachine` enforcing valid transitions (`pending`, `processing`, `on-hold`, `completed`, `cancelled`, `refunded`, `failed`) and emitting transition events.
   - **Strategy:** `SegmentRuleEvaluator` and `RfmScoringStrategy` for interchangeable evaluation logic.
   - **Observer (Domain Events):** Immutable domain events (`CustomerCreated`, `OrderCompleted`, `OrderShipped`).
2. `application/` — Use-case orchestrators and inbound/outbound ports:
   - **Repository Port:** `CustomerRepository`, `OrderRepository`, `CommunicationRepository`.
   - **Adapter Port:** `WooCommercePort`, `LlmPort`.
   - **Strategy Port:** `NotificationSender` (email in v1; extensible to SMS/push).
   - **Factory:** `MessageTemplateFactory` rendering channel-specific payloads with escaped variable interpolation.
   - **Transactional Outbox:** Writes domain events atomically alongside state changes before async dispatch.
3. `infrastructure/` — Concrete Prisma, WooCommerce HTTP, BullMQ, Nodemailer, and Anthropic/Mock LLM adapters.
4. `interfaces/` — NestJS HTTP controllers, Zod validation pipes, RBAC guards, and raw-body webhook endpoints.

## Alternatives Considered

- **Standard NestJS CRUD Service Pattern:** Faster initial boilerplate, but mixes Prisma queries, HTTP DTOs, and business rules in one layer, making >80% unit test coverage without a live database difficult.

## Consequences

- **Positive:** `domain/` and `application/` achieve >80% coverage in milliseconds using in-memory repositories; external vendors (WooCommerce, Anthropic, SMTP) are cleanly swappable.
- **Negative:** Slightly more files and DTO-to-domain mapping code; mitigated by keeping mappers co-located in `infrastructure/mappers/`.
