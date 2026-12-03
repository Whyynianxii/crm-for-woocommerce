import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AiAgentsUseCase } from '../../../src/application/use-cases/ai/ai-agents.use-case';
import { AutomationEngineUseCase } from '../../../src/application/use-cases/comms/automation-engine.use-case';
import {
  ForbiddenOperationError,
  NotFoundError,
} from '../../../src/application/use-cases/customers/customer.use-case';
import { OrderUseCase } from '../../../src/application/use-cases/orders/order.use-case';
import { SegmentUseCase } from '../../../src/application/use-cases/segments/segment.use-case';
import { AstSegmentEvaluationStrategy } from '../../../src/domain/services/segment-rule.evaluator';
import { HmacUnsubscribeTokenService } from '../../../src/infrastructure/auth/crypto-services';
import {
  InMemoryAuditLogRepository,
  InMemoryCommunicationRepository,
  InMemoryCustomerRepository,
  InMemoryDatabase,
  InMemoryOrderRepository,
  InMemorySegmentRepository,
  InMemorySyncRepository,
  seedInMemoryDatabase,
} from '../../../src/infrastructure/in-memory/in-memory-repositories';
import { MockLlmAdapter } from '../../../src/infrastructure/llm/mock-llm.adapter';
import { InMemoryNotificationSender } from '../../../src/infrastructure/messaging/mailpit-smtp.adapter';
import {
  InMemoryEventBus,
  InMemoryJobQueue,
} from '../../../src/infrastructure/queue/bullmq-queue.adapter';
import { MockWooCommerceAdapter } from '../../../src/infrastructure/woocommerce/mock-woocommerce.adapter';

describe('Orders, Segments, Delayed Automations & Edge-Case Coverage', () => {
  function setup() {
    const db = new InMemoryDatabase();
    seedInMemoryDatabase(db, 'default-store');
    const custRepo = new InMemoryCustomerRepository(db);
    const ordRepo = new InMemoryOrderRepository(db);
    const syncRepo = new InMemorySyncRepository(db);
    const commRepo = new InMemoryCommunicationRepository(db);
    const segRepo = new InMemorySegmentRepository(db);
    const auditRepo = new InMemoryAuditLogRepository(db);
    const woo = new MockWooCommerceAdapter();
    const sender = new InMemoryNotificationSender();
    const jobQueue = new InMemoryJobQueue();
    const eventBus = new InMemoryEventBus();
    const unsub = new HmacUnsubscribeTokenService('extra_test_secret_32_characters_long');

    const orders = new OrderUseCase(woo, ordRepo, custRepo, syncRepo, eventBus);
    const segments = new SegmentUseCase('default-store', segRepo, custRepo, ordRepo);
    const automation = new AutomationEngineUseCase(
      'http://localhost:3000',
      commRepo,
      custRepo,
      ordRepo,
      sender,
      jobQueue,
      unsub,
    );
    automation.registerObservers(eventBus);
    const ai = new AiAgentsUseCase(new MockLlmAdapter(), custRepo, ordRepo, commRepo, auditRepo);

    return {
      db,
      custRepo,
      ordRepo,
      commRepo,
      woo,
      sender,
      eventBus,
      orders,
      segments,
      automation,
      ai,
    };
  }

  it('adds shipment, pushes Woo customer note, and fires order.shipped automation', async () => {
    const { orders, woo, sender } = setup();
    const orderId = 'ffffffff-ffff-4fff-8fff-fffffffffff3';

    const listed = await orders.list({ status: 'processing' });
    expect(listed.total).toBe(1);

    const detail = await orders.getDetail(orderId);
    expect(detail.orderNumber).toBe('WC-5003');

    const updated = await orders.addShipment(orderId, {
      carrier: 'UPS',
      trackingNumber: '1Z999AA101',
      trackingUrl: 'https://ups.example/1Z999AA101',
      notifyCustomer: true,
    });
    expect(updated.shipments).toHaveLength(1);
    expect(woo.pushedNotes).toHaveLength(1);
    expect(woo.pushedNotes[0].customerNote).toBe(true);
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0].html).toContain('1Z999AA101');
  });

  it('creates, updates, lists customers, and deletes segments + evaluates all AST operators', async () => {
    const { segments } = setup();
    const created = await segments.createOrUpdateSegment({
      name: 'Medium Tier',
      description: 'Orders >= 1',
      rulesJson: {
        combinator: 'AND',
        conditions: [{ field: 'ordersCount', operator: 'gte', value: 1 }],
      },
      generatedByAi: true,
    });
    const { customers } = await segments.listCustomersForSegment(created.id);
    expect(customers.length).toBeGreaterThanOrEqual(2);
    await segments.deleteSegment(created.id);
    await expect(segments.deleteSegment(created.id)).rejects.toThrow(NotFoundError);

    const evalStrat = new AstSegmentEvaluationStrategy();
    const ctx = {
      ltvCents: 5000,
      ordersCount: 1,
      rfmRecency: 4,
      rfmFrequency: 1,
      rfmMonetary: 2,
      rfmSegment: 'new_customers',
      marketingConsent: true,
      tags: ['coffee'],
      daysSinceLastOrder: 10,
    };
    expect(
      evalStrat.matches(ctx, {
        combinator: 'AND',
        conditions: [{ field: 'ordersCount', operator: 'eq', value: 1 }],
      }),
    ).toBe(true);
    expect(
      evalStrat.matches(ctx, {
        combinator: 'AND',
        conditions: [{ field: 'ordersCount', operator: 'neq', value: 2 }],
      }),
    ).toBe(true);
    expect(
      evalStrat.matches(ctx, {
        combinator: 'AND',
        conditions: [{ field: 'ltvCents', operator: 'gt', value: 1000 }],
      }),
    ).toBe(true);
    expect(
      evalStrat.matches(ctx, {
        combinator: 'AND',
        conditions: [{ field: 'ltvCents', operator: 'lt', value: 9000 }],
      }),
    ).toBe(true);
    expect(
      evalStrat.matches(ctx, {
        combinator: 'AND',
        conditions: [{ field: 'rfmSegment', operator: 'contains', value: 'new' }],
      }),
    ).toBe(true);
    expect(
      evalStrat.matches(ctx, {
        combinator: 'AND',
        conditions: [{ field: 'tags', operator: 'in', value: ['coffee', 'tea'] }],
      }),
    ).toBe(true);
  });

  it('re-checks consent at delayed automation execution time, edits drafts/templates, and blocks anonymized AI access', async () => {
    const { automation, commRepo, custRepo, ai } = setup();
    const aliceId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
    const tpl = await automation.saveTemplate({
      name: 'Custom Promo',
      subject: 'Hello {{customer.firstName}}',
      bodyHtml: '<p>Offer</p>',
    });
    expect((await automation.listTemplates()).some((t) => t.id === tpl.id)).toBe(true);

    // Delayed run skipped if customer unsubscribes before fire time
    const runId = crypto.randomUUID();
    await commRepo.createAutomationRunIfNew({
      id: runId,
      ruleId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4',
      customerId: aliceId,
      triggerEntityId: 'ffffffff-ffff-4fff-8fff-fffffffffff1',
      idempotencyKey: `delayed:${runId}`,
      status: 'PENDING',
      scheduledFor: new Date(),
      executedAt: null,
    });
    const alice = (await custRepo.findById(aliceId))!;
    await custRepo.save({ ...alice, unsubscribedAt: new Date(), marketingConsent: false });
    const res = await automation.executeAutomationRun(runId);
    expect(res).toBeNull();
    expect((await commRepo.findAutomationRunById(runId))?.status).toBe('SKIPPED');

    // Outreach draft editing + anonymized AI block
    const draft = await commRepo.saveCommunicationLog({
      id: crypto.randomUUID(),
      customerId: aliceId,
      templateId: null,
      automationRunId: null,
      channel: 'email',
      direction: 'outbound',
      subject: 'Initial',
      bodyHtml: '<p>Initial</p>',
      status: 'DRAFT',
      providerMessageId: null,
      approvedByUserId: null,
      sentAt: null,
      createdAt: new Date(),
    });
    const edited = await automation.updateDraft(draft.id, { subject: 'Edited\nSubject' });
    expect(edited.subject).toBe('Edited Subject');

    await custRepo.save({ ...alice, anonymizedAt: new Date() });
    await expect(
      ai.runCustomerInsightAgent(aliceId, '11111111-1111-4111-8111-111111111111'),
    ).rejects.toThrow(ForbiddenOperationError);
  });
});
