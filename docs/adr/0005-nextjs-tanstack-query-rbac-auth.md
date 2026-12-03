# ADR-0005: Next.js + TanStack Query + shadcn/ui Frontend and Role-Based Auth

- **Status:** Accepted
- **Date:** 2026-12-03
- **AI-Role:** Architect

## Context

The CRM UI needs dense, responsive data views (Customer 360, Order timelines, Sync Health/DLQ inspector, Template editor, Analytics charts, AI Agent drawer) plus simple role-based access (`admin` vs `agent`).

## Decision

- **Frontend:** Next.js (App Router, TypeScript) + Tailwind CSS + shadcn/ui primitives + TanStack Query for client-side caching, optimistic updates, and background invalidation after mutations/replays.
- **Authentication & RBAC:** Email + password authentication backed by bcrypt/scrypt password hashes in PostgreSQL and signed JWTs (stored in `HttpOnly` cookies with `POST /api/v1/auth/logout`, or `Authorization: Bearer` for API clients/tests). Browser requests are proxied same-origin via Next.js `/api/proxy/*` (preventing cross-origin CSRF), `/auth/login` is rate-limited, startup validates `JWT_SECRET` / `WOO_WEBHOOK_SECRET`, and NestJS `RolesGuard` enforces `admin` vs `agent` permissions at the controller boundary.
- **Validation:** Shared Zod schemas validate API request/response payloads and frontend forms consistently.

## Alternatives Considered

- **Next.js Server Actions calling Prisma directly:** Bypasses the NestJS Hexagonal API layer and duplicates auth/validation logic.
- **External OAuth/SaaS Auth (Auth0/Clerk):** Adds external account setup friction to a self-contained Docker Compose hackathon demo.

## Consequences

- **Positive:** Clean API boundary documented via OpenAPI; zero external auth dependencies to run locally; crisp, accessible UI via shadcn/ui.
- **Negative:** Requires CORS / cookie configuration between `:3000` (web) and `:4000` (api) in local dev, handled explicitly in `.env.example` and `docker-compose.yml`.
