# ADR-0003: PostgreSQL + Prisma and Redis + BullMQ for Persistence and Async Jobs

- **Status:** Accepted
- **Date:** 2026-12-03
- **AI-Role:** Architect

## Context

The CRM needs relational integrity for customers, orders, refunds, and financial totals, JSONB flexibility for custom fields, segment rules, and webhook payloads, plus reliable delayed jobs (e.g., 60-day win-back delays, exponential backoff retries, nightly cron reconciliation).

## Decision

We will use **PostgreSQL 16 + Prisma ORM** for primary persistence and **Redis 7 + BullMQ** for background job queues, delayed automation steps, repeatable reconciliation schedules, and retry orchestration.

- **Idempotency & Outbox:** PostgreSQL `UNIQUE` constraints on `WebhookInbox.deliveryId` and `OutboxEvent.idempotencyKey` guarantee exactly-once effect semantics even if BullMQ delivers a job at-least-once. If BullMQ `queue.add()` fails after inserting `WebhookInbox`, the row is marked `ENQUEUE_FAILED` and `500` is returned so WooCommerce retries, backed by a 60-second `PENDING` orphan sweeper.
- **Dead-Letter Handling:** Exhausted BullMQ jobs are persisted to PostgreSQL (`DeadLetterEvent` with `status` and `replayCount`) so admins can inspect full error traces and replay them with a fresh BullMQ `jobId` from the CRM UI without Redis CLI access.

## Alternatives Considered

1. **PostgreSQL-only job queue (e.g., pg-boss):** Reduces one infra component, but lacks BullMQ's mature delayed-job primitives, rate limiting (needed for WooCommerce REST API pagination), and repeatable cron semantics.
2. **MongoDB:** Weak transactional guarantees across multi-table order/outbox/LTV updates.

## Consequences

- **Positive:** Strong ACID transactions for Outbox + LTV updates; Prisma provides type-safe migrations and clean repository implementations; BullMQ handles delayed automations and rate-limited backfill cleanly.
- **Negative:** Requires both PostgreSQL and Redis in Docker Compose and CI (handled via `docker-compose.yml` and Testcontainers).
