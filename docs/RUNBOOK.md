# Operational Runbook (`docs/RUNBOOK.md`)

## 1. Deployment Procedures

### Local Stack (Docker Compose)
1. Copy `.env.example` to `.env` and set strong random values (`>= 32` chars) for `JWT_SECRET`, `UNSUBSCRIBE_SECRET`, and `WOO_WEBHOOK_SECRET`.
2. Start all services:
   ```bash
   docker compose up -d --build
   ```
3. Verify `wp-cli-seed` completed (`docker compose logs wp-cli-seed`) and API health (`curl http://localhost:4000/api/v1/health`).
4. Seed PostgreSQL initial admin/agent accounts, templates, and automation rules:
   ```bash
   docker compose exec api npm run prisma:seed --workspace=apps/api
   ```
5. Open `/sync-health` as `admin` and click **Run Paginated Backfill**.

### Production Deployment (Managed Postgres + Redis + API + Web)
- **API (`apps/api`):** Deploy container (`apps/api/Dockerfile`) on Railway/Render/Fly.io with `NODE_ENV=production`, `STORAGE_DRIVER=prisma`, `QUEUE_DRIVER=bullmq`, `WOO_PROVIDER=http`, `EMAIL_PROVIDER=smtp`, `COOKIE_SECURE=true`, and HTTPS termination.
- **Web (`apps/web`):** Deploy container (`apps/web/Dockerfile`) or Vercel with `API_INTERNAL_URL=https://<api-domain>`.
- **WooCommerce Webhooks:** Configure `https://<api-domain>/api/v1/webhooks/woocommerce` for `order.created`, `order.updated`, `order.deleted`, `customer.created`, and `customer.updated` with the matching `WOO_WEBHOOK_SECRET`.

---

## 2. Backup & Restore

- **PostgreSQL Backup:**
  ```bash
  pg_dump "$DATABASE_URL" --format=custom --file="crm_backup_$(date +%Y%m%d_%H%M).dump"
  ```
- **PostgreSQL Restore:**
  ```bash
  pg_restore --clean --if-exists --dbname="$DATABASE_URL" crm_backup_YYYYMMDD_HHMM.dump
  ```
- **Redis:** BullMQ holds transient job state; PostgreSQL `WebhookInbox`, `OutboxEvent`, `AutomationRun`, and `DeadLetterEvent` are the durable sources of truth.

---

## 3. Webhook Troubleshooting

| Symptom | Likely Cause | Resolution |
| :--- | :--- | :--- |
| **`401 Unauthorized` on `/webhooks/woocommerce`** | `WOO_WEBHOOK_SECRET` mismatch or body modified by a proxy before NestJS raw-body capture. | Verify `WOO_WEBHOOK_SECRET` matches WooCommerce > Settings > Advanced > Webhooks; ensure reverse proxy forwards raw bytes untouched and NestJS boots with `rawBody: true`. |
| **Local Docker WooCommerce not delivering webhooks** | WordPress `wp_safe_remote_post()` blocks internal Docker hostnames (`http://api:4000`). | Confirm `infra/wordpress/mu-plugins/allow-docker-webhooks.php` is mounted into `/var/www/html/wp-content/mu-plugins/`. |
| **Events stuck in `WebhookInbox` `PENDING`** | Temporary Redis outage during enqueue. | The 60-second `sweepStaleWebhooks()` job automatically re-enqueues `PENDING` / `ENQUEUE_FAILED` rows once Redis recovers. |
| **Failed event in Dead-Letter Queue (`OPEN`)** | Downstream validation or transient outage exhausted 5 retries. | Inspect the payload & stack trace on `/sync-health` (or `GET /api/v1/sync/dlq`) and click **Replay** (`POST /api/v1/sync/dlq/:id/replay`). |

---

## 4. Manual Re-Sync & Reconciliation

- **Incremental Delta Reconcile:** Click **Run Reconciliation** on `/sync-health` or call `POST /api/v1/sync/reconcile` (as `admin`). Queries `modified_after = lastReconcileAt - 15m`.
- **Full Paginated Backfill:** Click **Run Paginated Backfill** on `/sync-health` or call `POST /api/v1/sync/backfill` (as `admin`). Resumes cleanly via `SyncCursor` and preserves canonical hashes to avoid duplicate emails.
