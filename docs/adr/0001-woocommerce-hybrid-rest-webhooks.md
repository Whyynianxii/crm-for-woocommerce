# ADR-0001: Hybrid WooCommerce Integration (REST API v3 + Signed Webhooks)

- **Status:** Accepted
- **Date:** 2026-12-03
- **AI-Role:** Architect

## Context

CRM-for-WooCommerce must keep customers, orders, refunds, and tracking notes synchronized with a WooCommerce store. Three integration mechanisms exist: (1) polling the WooCommerce REST API v3, (2) installing a custom PHP plugin inside WordPress that hooks WooCommerce actions, or (3) combining WooCommerce Webhooks for real-time change events with the REST API v3 for backfill, outbound writes, and reconciliation.

## Decision

We will integrate via a **Hybrid REST API v3 + HMAC-SHA256 Signed Webhooks** architecture behind a hexagonal `WooCommercePort` interface.

- **Real-time ingress:** WooCommerce delivers `order.created`, `order.updated`, `order.deleted`, `customer.created`, and `customer.updated` webhooks to `/api/v1/webhooks/woocommerce`. Every request is verified against `X-WC-Webhook-Signature` using length-checked `crypto.timingSafeEqual` on the unparsed raw request body (`order.deleted` soft-deletes via `deletedAt` and recalculates LTV/RFM).
- **Backfill & reconciliation:** Paginated `GET /wp-json/wc/v3/customers` and `/orders` using `X-WP-TotalPages` performs initial backfill and nightly `modified_after` reconciliation.
- **Push-back:** Order status updates and shipment tracking notes (`customer_note: true`) are pushed back via `PUT /wp-json/wc/v3/orders/:id` and `POST /wp-json/wc/v3/orders/:id/notes` with `canonicalHash` comparison over normalized domain fields to prevent webhook echo loops without dropping genuine store updates.

## Alternatives Considered

1. **REST API Polling Only:** Simple, but wastes API requests when idle and introduces unacceptable latency for time-sensitive communication workflows (e.g., first-purchase thank-you emails).
2. **Custom WordPress PHP Plugin:** Gains direct `$wpdb` and PHP hook access, but risks slowing or breaking WooCommerce checkout during CRM downtime, couples upgrades to WordPress/PHP internals, and complicates local/CI testing.

## Consequences

- **Positive:** Zero checkout impact on WooCommerce; compatible with WooCommerce HPOS; clean contract testing using recorded JSON fixtures; independent scaling and deployment of the CRM.
- **Negative:** Requires raw-body buffering before JSON parsing in NestJS and explicit idempotency + out-of-order timestamp checks + echo-loop suppression for bidirectional updates.
