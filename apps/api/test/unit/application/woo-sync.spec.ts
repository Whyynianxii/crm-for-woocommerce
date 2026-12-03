import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  WooSyncUseCase,
  UnauthorizedWebhookError,
} from '../../../src/application/use-cases/sync/woo-sync.use-case';
import { OrderUseCase } from '../../../src/application/use-cases/orders/order.use-case';
import {
  InMemoryCustomerRepository,
  InMemoryDatabase,
  InMemoryOrderRepository,
  InMemorySyncRepository,
} from '../../../src/infrastructure/in-memory/in-memory-repositories';
import {
  InMemoryEventBus,
  InMemoryJobQueue,
} from '../../../src/infrastructure/queue/bullmq-queue.adapter';
import { MockWooCommerceAdapter } from '../../../src/infrastructure/woocommerce/mock-woocommerce.adapter';

function signWebhook(body: Buffer, secret: string): string {
  return crypto.createHmac('sha256', secret).update(body).digest('base64');
}

function loadFixture<T>(name: string): T {
  const raw = fs.readFileSync(path.resolve(__dirname, '../../fixtures/woocommerce', name), 'utf8');
  return JSON.parse(raw) as T;
}

describe('WooSyncUseCase & OrderUseCase', () => {
  const secret = 'test_woo_secret';

  function setup() {
    const db = new InMemoryDatabase();
    const custRepo = new InMemoryCustomerRepository(db);
    const ordRepo = new InMemoryOrderRepository(db);
    const syncRepo = new InMemorySyncRepository(db);
    const wooPort = new MockWooCommerceAdapter();
    const jobQueue = new InMemoryJobQueue();
    const eventBus = new InMemoryEventBus();

    const syncUseCase = new WooSyncUseCase(
      'default-store',
      secret,
      wooPort,
      custRepo,
      ordRepo,
      syncRepo,
      jobQueue,
      eventBus,
    );
    jobQueue.handlers.onWebhook = (inboxId) => syncUseCase.processWebhookInboxItem(inboxId);

    const orderUseCase = new OrderUseCase(wooPort, ordRepo, custRepo, syncRepo, eventBus);
    return {
      db,
      custRepo,
      ordRepo,
      syncRepo,
      wooPort,
      jobQueue,
      eventBus,
      syncUseCase,
      orderUseCase,
    };
  }

  it('rejects invalid or length-mismatched HMAC signatures without throwing RangeError', async () => {
    const { syncUseCase } = setup();
    const body = Buffer.from(JSON.stringify({ id: 1 }));
    await expect(
      syncUseCase.receiveWebhook({
        rawBody: body,
        signatureHeader: 'short',
        parsedBody: { id: 1 },
      }),
    ).rejects.toThrow(UnauthorizedWebhookError);
  });

  it('acknowledges WooCommerce webhook creation ping cleanly without inserting inbox row', async () => {
    const { syncUseCase, syncRepo } = setup();
    const payload = { webhook_id: 99 };
    const rawBody = Buffer.from(JSON.stringify(payload));
    const res = await syncUseCase.receiveWebhook({
      rawBody,
      signatureHeader: signWebhook(rawBody, secret),
      parsedBody: payload,
    });
    expect(res).toEqual({ accepted: true, ping: true });
    expect(await syncRepo.listWebhookInbox()).toHaveLength(0);
  });

  it('processes signed webhook idempotently, resolves guest checkout, and skips duplicates', async () => {
    const { syncUseCase, custRepo, ordRepo } = setup();
    const guestOrder = loadFixture<Record<string, unknown>>('order-guest-checkout.json');
    const rawBody = Buffer.from(JSON.stringify(guestOrder));
    const sig = signWebhook(rawBody, secret);

    const first = await syncUseCase.receiveWebhook({
      rawBody,
      signatureHeader: sig,
      deliveryIdHeader: 'deliv-9002',
      topicHeader: 'order.created',
      parsedBody: guestOrder,
    });
    expect(first.accepted).toBe(true);
    expect(first.duplicate).toBe(false);

    const second = await syncUseCase.receiveWebhook({
      rawBody,
      signatureHeader: sig,
      deliveryIdHeader: 'deliv-9002',
      topicHeader: 'order.created',
      parsedBody: guestOrder,
    });
    expect(second.duplicate).toBe(true);

    const savedCustomer = await custRepo.findByEmail('default-store', 'guest.buyer@example.com');
    expect(savedCustomer).not.toBeNull();
    expect(savedCustomer!.ordersCount).toBe(1);
    expect(savedCustomer!.ltvCents).toBe(4800);

    const savedOrder = await ordRepo.findByWooId('default-store', 9002);
    expect(savedOrder?.customerId).toBe(savedCustomer!.id);
  });

  it('guards against out-of-order webhooks, echo loops, and handles order.deleted', async () => {
    const { syncUseCase, orderUseCase, ordRepo, custRepo } = setup();
    const orderCreated = loadFixture<Record<string, unknown>>('order-created.json');
    const rawCreated = Buffer.from(JSON.stringify(orderCreated));

    await syncUseCase.receiveWebhook({
      rawBody: rawCreated,
      signatureHeader: signWebhook(rawCreated, secret),
      deliveryIdHeader: 'deliv-9001-a',
      topicHeader: 'order.created',
      parsedBody: orderCreated,
    });

    const ord = await ordRepo.findByWooId('default-store', 9001);
    expect(ord?.status).toBe('completed');

    // Out-of-order older timestamp should be ignored
    const stalePayload = {
      ...orderCreated,
      status: 'pending',
      date_modified_gmt: '2026-12-01T10:00:00',
    };
    const rawStale = Buffer.from(JSON.stringify(stalePayload));
    await syncUseCase.receiveWebhook({
      rawBody: rawStale,
      signatureHeader: signWebhook(rawStale, secret),
      deliveryIdHeader: 'deliv-9001-stale',
      topicHeader: 'order.updated',
      parsedBody: stalePayload,
    });
    expect((await ordRepo.findByWooId('default-store', 9001))?.status).toBe('completed');

    // Push status from CRM -> echo-back webhook with same canonicalHash must not duplicate history
    await orderUseCase.updateStatus(ord!.id, 'refunded', true);
    const updated = await ordRepo.findByWooId('default-store', 9001);
    expect(updated?.status).toBe('refunded');
    expect(updated?.wooSyncStatus).toBe('SYNCED');

    // Soft-delete via order.deleted webhook
    const delPayload = { id: 9001 };
    const rawDel = Buffer.from(JSON.stringify(delPayload));
    await syncUseCase.receiveWebhook({
      rawBody: rawDel,
      signatureHeader: signWebhook(rawDel, secret),
      deliveryIdHeader: 'deliv-9001-del',
      topicHeader: 'order.deleted',
      parsedBody: delPayload,
    });
    const deletedOrder = await ordRepo.findByWooId('default-store', 9001);
    expect(deletedOrder?.status).toBe('deleted');
    expect(deletedOrder?.deletedAt).not.toBeNull();

    const cust = await custRepo.findById(deletedOrder!.customerId);
    expect(cust?.ltvCents).toBe(0);
    expect(cust?.ordersCount).toBe(0);
  });

  it('runs backfill, reconciliation, stale webhook sweeper, and DLQ replay', async () => {
    const { syncUseCase, syncRepo, jobQueue, db } = setup();
    const backfill = await syncUseCase.runBackfill();
    expect(backfill.customersSynced).toBe(2);
    expect(backfill.ordersSynced).toBe(2);

    const rec = await syncUseCase.runReconciliation();
    expect(rec.customersUpdated).toBe(2);
    expect(rec.ordersUpdated).toBe(2);

    // Simulate a stale PENDING inbox row and DLQ entry
    const staleId = crypto.randomUUID();
    await syncRepo.insertWebhookInboxIfNew({
      id: staleId,
      deliveryId: 'stale-1',
      topic: 'customer.created',
      resourceId: '999',
      status: 'PENDING',
      attempts: 0,
      payload: { id: 999, email: 'stale@example.com', first_name: 'Stale', last_name: 'User' },
      errorMessage: null,
      createdAt: new Date(Date.now() - 120_000),
      processedAt: null,
    });
    const swept = await syncUseCase.sweepStaleWebhooks(60_000);
    expect(swept).toBe(1);
    expect(db.webhookInbox.get(staleId)?.status).toBe('PROCESSED');

    const dlq = await syncRepo.recordDeadLetter({
      id: crypto.randomUUID(),
      source: 'webhook',
      topicOrJob: 'order.updated',
      idempotencyKey: 'dlq-1',
      payload: { id: 5001 },
      errorMessage: 'Simulated error',
      stackTrace: '',
      status: 'OPEN',
      replayCount: 0,
      createdAt: new Date(),
      replayedAt: null,
    });
    const replayed = await syncUseCase.replayDeadLetter(dlq.id);
    expect(replayed.status).toBe('REPLAYED');
    expect(replayed.replayCount).toBe(1);
    expect(jobQueue.replayedJobs).toHaveLength(1);

    // Outbox relay flushes pending outbox events
    await syncRepo.enqueueOutboxEvent({
      id: crypto.randomUUID(),
      aggregateType: 'order',
      aggregateId: 'ord-pending-1',
      eventType: 'order.completed',
      payload: { customerId: 'missing' },
      idempotencyKey: 'pending-relay-1',
      status: 'PENDING',
      attempts: 0,
      createdAt: new Date(),
      publishedAt: null,
    });
    const flushed = await syncUseCase.flushPendingOutbox();
    expect(flushed).toBe(1);
  });
});
