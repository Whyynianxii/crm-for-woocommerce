import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LlmPort } from '../../../src/application/ports/llm.port';
import { NotificationSender } from '../../../src/application/ports/messaging.port';
import { AiAgentsUseCase } from '../../../src/application/use-cases/ai/ai-agents.use-case';
import { AutomationEngineUseCase } from '../../../src/application/use-cases/comms/automation-engine.use-case';
import {
  BadRequestError,
  CustomerUseCase,
  ForbiddenOperationError,
  NotFoundError,
} from '../../../src/application/use-cases/customers/customer.use-case';
import { OrderUseCase } from '../../../src/application/use-cases/orders/order.use-case';
import { WooSyncUseCase } from '../../../src/application/use-cases/sync/woo-sync.use-case';
import { HmacUnsubscribeTokenService } from '../../../src/infrastructure/auth/crypto-services';
import {
  InMemoryAuditLogRepository,
  InMemoryCommunicationRepository,
  InMemoryCustomerRepository,
  InMemoryDatabase,
  InMemoryOrderRepository,
  InMemorySyncRepository,
  seedInMemoryDatabase,
} from '../../../src/infrastructure/in-memory/in-memory-repositories';
import {
  InMemoryEventBus,
  InMemoryJobQueue,
} from '../../../src/infrastructure/queue/bullmq-queue.adapter';
import { MockWooCommerceAdapter } from '../../../src/infrastructure/woocommerce/mock-woocommerce.adapter';

describe('Error & Defensive Branch Coverage', () => {
  function setup() {
    const db = new InMemoryDatabase();
    seedInMemoryDatabase(db, 'default-store');
    const custRepo = new InMemoryCustomerRepository(db);
    const ordRepo = new InMemoryOrderRepository(db);
    const syncRepo = new InMemorySyncRepository(db);
    const commRepo = new InMemoryCommunicationRepository(db);
    const auditRepo = new InMemoryAuditLogRepository(db);
    const woo = new MockWooCommerceAdapter();
    const jobQueue = new InMemoryJobQueue();
    const eventBus = new InMemoryEventBus();
    const unsub = new HmacUnsubscribeTokenService('branch_secret_32_characters_long!!');

    const failingSender: NotificationSender = {
      channel: 'email',
      async send() {
        throw new Error('SMTP down');
      },
    };

    const customers = new CustomerUseCase(
      'default-store',
      custRepo,
      ordRepo,
      commRepo,
      syncRepo,
      auditRepo,
    );
    const orders = new OrderUseCase(woo, ordRepo, custRepo, syncRepo, eventBus);
    const automation = new AutomationEngineUseCase(
      'http://localhost:3000',
      commRepo,
      custRepo,
      ordRepo,
      failingSender,
      jobQueue,
      unsub,
    );
    const sync = new WooSyncUseCase(
      'default-store',
      'sec',
      woo,
      custRepo,
      ordRepo,
      syncRepo,
      jobQueue,
      eventBus,
    );
    return {
      db,
      custRepo,
      ordRepo,
      syncRepo,
      commRepo,
      auditRepo,
      woo,
      customers,
      orders,
      automation,
      sync,
    };
  }

  it('handles missing entities, invalid merges, CSV row errors, and anonymized mutations', async () => {
    const { customers, orders, custRepo } = setup();
    const aliceId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';

    await expect(customers.getCustomer360('missing')).rejects.toThrow(NotFoundError);
    await expect(customers.mergeCustomers(aliceId, aliceId)).rejects.toThrow(BadRequestError);
    await expect(customers.mergeCustomers(aliceId, 'missing')).rejects.toThrow(NotFoundError);
    await expect(orders.getDetail('missing')).rejects.toThrow(NotFoundError);
    await expect(orders.updateStatus('missing', 'completed', false)).rejects.toThrow(NotFoundError);
    await expect(
      orders.addShipment('missing', { carrier: 'UPS', trackingNumber: '123' }),
    ).rejects.toThrow(NotFoundError);

    const csv = await customers.importCsv('email,firstName\nnot-an-email,Bob');
    expect(csv.imported).toBe(0);
    expect(csv.errors).toHaveLength(1);

    const alice = (await custRepo.findById(aliceId))!;
    await custRepo.save({ ...alice, anonymizedAt: new Date() });
    await expect(customers.updateCustomer(aliceId, { firstName: 'X' })).rejects.toThrow(
      ForbiddenOperationError,
    );
    await expect(customers.addNote(aliceId, 'u1', 'hi')).rejects.toThrow(ForbiddenOperationError);
    await expect(customers.updateConsent(aliceId, 'u1', true, 'crm')).rejects.toThrow(
      ForbiddenOperationError,
    );
  });

  it('marks order wooSyncStatus FAILED when Woo push throws and handles SMTP failure', async () => {
    const { orders, woo, automation, commRepo } = setup();
    woo.updateOrderStatus = async () => {
      throw new Error('Woo unreachable');
    };
    const updated = await orders.updateStatus(
      'ffffffff-ffff-4fff-8fff-fffffffffff3',
      'completed',
      true,
    );
    expect(updated.wooSyncStatus).toBe('FAILED');

    const runId = crypto.randomUUID();
    await commRepo.createAutomationRunIfNew({
      id: runId,
      ruleId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4',
      customerId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
      triggerEntityId: 'ffffffff-ffff-4fff-8fff-fffffffffff1',
      idempotencyKey: `fail:${runId}`,
      status: 'PENDING',
      scheduledFor: new Date(),
      executedAt: null,
    });
    const log = await automation.executeAutomationRun(runId);
    expect(log?.status).toBe('FAILED');
  });

  it('records AI agent failure when LLM repeatedly fails schema validation', async () => {
    const { custRepo, ordRepo, commRepo, auditRepo } = setup();
    const badLlm: LlmPort = {
      async completeWithTools() {
        return { stopReason: 'end_turn', text: 'not valid json' };
      },
    };
    const ai = new AiAgentsUseCase(badLlm, custRepo, ordRepo, commRepo, auditRepo);
    await expect(
      ai.runSegmentAgent('all buyers', '11111111-1111-4111-8111-111111111111'),
    ).rejects.toThrow();
    const logs = await ai.listAuditLogs();
    expect(logs[0].status).toBe('FAILED');
  });

  it('handles guest orders with missing billing email cleanly without colliding', async () => {
    const { sync, db } = setup();
    await sync.ingestWooOrder({
      id: 7771,
      customer_id: 0,
      status: 'processing',
      currency: 'USD',
      total: '19.00',
      date_created_gmt: '2026-12-02T00:00:00',
      date_modified_gmt: '2026-12-02T00:00:00',
      billing: { first_name: 'NoEmail', last_name: 'Guest' },
    });
    await sync.ingestWooOrder({
      id: 7772,
      customer_id: 0,
      status: 'processing',
      currency: 'USD',
      total: '29.00',
      date_created_gmt: '2026-12-02T01:00:00',
      date_modified_gmt: '2026-12-02T01:00:00',
      billing: { first_name: 'Second', last_name: 'NoEmail' },
    });
    const guests = Array.from(db.customers.values()).filter((c) => c.email === null);
    expect(guests).toHaveLength(2);
  });

  it('records DeadLetterEvent on webhook processing failure and handles ENQUEUE_FAILED recovery', async () => {
    const { db, custRepo, ordRepo, syncRepo, woo } = setup();
    let shouldFailEnqueue = true;
    const flakyQueue = {
      async enqueueWebhookProcessing() {
        if (shouldFailEnqueue) throw new Error('Redis down');
      },
      async enqueueDelayedAutomation() {},
      async enqueueDeadLetterReplay() {},
    };
    const bus = new InMemoryEventBus();
    const sync = new WooSyncUseCase(
      'default-store',
      'sec',
      woo,
      custRepo,
      ordRepo,
      syncRepo,
      flakyQueue,
      bus,
    );

    const payload = { id: 444, email: 'retry@example.com', first_name: 'Retry', last_name: 'User' };
    const rawBody = Buffer.from(JSON.stringify(payload));
    const sig = crypto.createHmac('sha256', 'sec').update(rawBody).digest('base64');

    await expect(
      sync.receiveWebhook({
        rawBody,
        signatureHeader: sig,
        deliveryIdHeader: 'flaky-1',
        topicHeader: 'customer.created',
        parsedBody: payload,
      }),
    ).rejects.toThrow('Redis down');

    shouldFailEnqueue = false;
    const recovered = await sync.receiveWebhook({
      rawBody,
      signatureHeader: sig,
      deliveryIdHeader: 'flaky-1',
      topicHeader: 'customer.created',
      parsedBody: payload,
    });
    expect(recovered.duplicate).toBe(false);

    // Force failure inside processWebhookInboxItem -> records DLQ
    const badInboxId = crypto.randomUUID();
    await syncRepo.insertWebhookInboxIfNew({
      id: badInboxId,
      deliveryId: 'bad-order-1',
      topic: 'order.created',
      resourceId: '888',
      status: 'PENDING',
      attempts: 0,
      payload: { id: 888, customer_id: 0, status: 'processing', currency: 'USD', total: '10.00' },
      errorMessage: null,
      createdAt: new Date(),
      processedAt: null,
    });
    ordRepo.saveOrderGraph = async () => {
      throw new Error('DB constraint error');
    };
    await expect(sync.processWebhookInboxItem(badInboxId)).rejects.toThrow('DB constraint error');
    expect(db.deadLetters.size).toBe(1);
    expect((await syncRepo.listDeadLetters())[0].status).toBe('OPEN');
  });

  it('rejects sendApprovedEmail for unsubscribed/anonymized/missing customers and handles delayed rules', async () => {
    const { automation, custRepo, commRepo } = setup();
    const aliceId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
    const marcusId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';

    await expect(
      automation.sendApprovedEmail({
        customerId: 'missing',
        approvedByUserId: 'u1',
        subject: 'Hi',
        bodyHtml: '<p>Hi</p>',
      }),
    ).rejects.toThrow(NotFoundError);

    const marcus = (await custRepo.findById(marcusId))!;
    await custRepo.save({ ...marcus, unsubscribedAt: new Date(), marketingConsent: false });
    await expect(
      automation.sendApprovedEmail({
        customerId: marcusId,
        approvedByUserId: 'u1',
        subject: 'Hi',
        bodyHtml: '<p>Hi</p>',
      }),
    ).rejects.toThrow(ForbiddenOperationError);

    const alice = (await custRepo.findById(aliceId))!;
    await custRepo.save({ ...alice, anonymizedAt: new Date() });
    await expect(
      automation.sendApprovedEmail({
        customerId: aliceId,
        approvedByUserId: 'u1',
        subject: 'Hi',
        bodyHtml: '<p>Hi</p>',
      }),
    ).rejects.toThrow(ForbiddenOperationError);

    // Delayed automation enrollment (7-day review request)
    await custRepo.save({
      ...alice,
      anonymizedAt: null,
      marketingConsent: true,
      unsubscribedAt: null,
    });
    const count = await automation.handleDomainEvent({
      eventType: 'order.completed',
      aggregateType: 'order',
      aggregateId: 'ffffffff-ffff-4fff-8fff-fffffffffff1',
      idempotencyKey: 'delay-test-1',
      occurredAt: new Date().toISOString(),
      payload: { customerId: aliceId },
    });
    expect(count).toBeGreaterThanOrEqual(1);
    expect(await commRepo.findAutomationRunById('missing')).toBeNull();
  });

  it('skips PII re-hydration on anonymized customer and follows mergedIntoId chains on sync', async () => {
    const { sync, custRepo, db } = setup();
    const aliceId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
    const marcusId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';

    // Anonymize Marcus, then simulate incoming customer.updated webhook for wooCustomerId 102
    const marcus = (await custRepo.findById(marcusId))!;
    await custRepo.save({ ...marcus, anonymizedAt: new Date() });
    const skipped = await sync.ingestWooCustomer({
      id: 102,
      email: 'marcus.new@example.com',
      first_name: 'Marcus',
      last_name: 'Rehydrated',
      date_modified_gmt: '2026-12-03T12:00:00',
    });
    expect(skipped.anonymizedAt).not.toBeNull();
    expect(skipped.lastName).toBe('Vance');

    // Merge secondary into Alice, then ingest webhook referencing secondary ID
    const secondaryId = crypto.randomUUID();
    await custRepo.save({
      id: secondaryId,
      storeId: 'default-store',
      wooCustomerId: 9999,
      email: 'dup@example.com',
      firstName: 'Dup',
      lastName: 'Stub',
      phone: '',
      billingAddress: null,
      shippingAddress: null,
      ltvCents: 0,
      ordersCount: 0,
      rfmRecency: 1,
      rfmFrequency: 1,
      rfmMonetary: 1,
      rfmSegment: 'prospect',
      marketingConsent: true,
      unsubscribedAt: null,
      anonymizedAt: null,
      mergedIntoId: aliceId,
      wooUpdatedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const resolved = await sync.ingestWooCustomer({
      id: 9999,
      email: 'dup@example.com',
      first_name: 'Alice',
      last_name: 'Updated',
      date_modified_gmt: '2026-12-03T12:00:00',
    });
    expect(resolved.id).toBe(aliceId);
    expect(db.customers.get(secondaryId)?.mergedIntoId).toBe(aliceId);
  });
});
