import { describe, expect, it } from 'vitest';
import { AiAgentsUseCase } from '../../../src/application/use-cases/ai/ai-agents.use-case';
import { AnalyticsUseCase } from '../../../src/application/use-cases/analytics/analytics.use-case';
import { AutomationEngineUseCase } from '../../../src/application/use-cases/comms/automation-engine.use-case';
import { MessageTemplateFactory } from '../../../src/application/use-cases/comms/template-factory';
import { SegmentUseCase } from '../../../src/application/use-cases/segments/segment.use-case';
import { HmacUnsubscribeTokenService } from '../../../src/infrastructure/auth/crypto-services';
import {
  InMemoryAuditLogRepository,
  InMemoryCommunicationRepository,
  InMemoryCustomerRepository,
  InMemoryDatabase,
  InMemoryOrderRepository,
  InMemorySegmentRepository,
  seedInMemoryDatabase,
} from '../../../src/infrastructure/in-memory/in-memory-repositories';
import { MockLlmAdapter } from '../../../src/infrastructure/llm/mock-llm.adapter';
import { InMemoryNotificationSender } from '../../../src/infrastructure/messaging/mailpit-smtp.adapter';
import {
  InMemoryEventBus,
  InMemoryJobQueue,
} from '../../../src/infrastructure/queue/bullmq-queue.adapter';

describe('Templates, Automations, Segments, Analytics & Agentic AI', () => {
  function setup() {
    const db = new InMemoryDatabase();
    seedInMemoryDatabase(db, 'default-store');
    const custRepo = new InMemoryCustomerRepository(db);
    const ordRepo = new InMemoryOrderRepository(db);
    const commRepo = new InMemoryCommunicationRepository(db);
    const segRepo = new InMemorySegmentRepository(db);
    const auditRepo = new InMemoryAuditLogRepository(db);
    const sender = new InMemoryNotificationSender();
    const jobQueue = new InMemoryJobQueue();
    const eventBus = new InMemoryEventBus();
    const unsub = new HmacUnsubscribeTokenService('unsub_test_secret_32_characters_long');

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

    const aiAgents = new AiAgentsUseCase(
      new MockLlmAdapter(),
      custRepo,
      ordRepo,
      commRepo,
      auditRepo,
    );
    const segments = new SegmentUseCase('default-store', segRepo, custRepo, ordRepo);
    const analytics = new AnalyticsUseCase('default-store', custRepo, ordRepo, segRepo);

    return {
      db,
      custRepo,
      ordRepo,
      commRepo,
      sender,
      eventBus,
      unsub,
      automation,
      aiAgents,
      segments,
      analytics,
    };
  }

  it('MessageTemplateFactory escapes HTML variables and strips CRLF in subjects', () => {
    const factory = new MessageTemplateFactory();
    const rendered = factory.createMessage(
      {
        id: 't1',
        name: 'Test',
        channel: 'email',
        subject: 'Hi {{customer.firstName}}\r\nBcc: attacker@evil.com',
        bodyHtml: '<p>Hello {{customer.firstName}}</p><script>alert(1)</script>',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        customer: {
          firstName: '<img src=x onerror=alert(1)>Alice',
          lastName: 'Chen',
          email: 'alice@example.com',
          ltvFormatted: '$100.00',
        },
        unsubscribeUrl: 'http://localhost:3000/unsubscribe/tok',
      },
    );

    expect(rendered.subject).not.toContain('\r');
    expect(rendered.subject).not.toContain('\n');
    expect(rendered.bodyHtml).not.toContain('<script>');
    expect(rendered.bodyHtml).toContain('&lt;img');
  });

  it('fires automation on first order, prevents duplicates, and handles two-step signed unsubscribe', async () => {
    const { eventBus, sender, unsub, automation, custRepo } = setup();
    const marcusId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';

    await eventBus.publish({
      eventType: 'order.completed',
      aggregateType: 'order',
      aggregateId: 'ffffffff-ffff-4fff-8fff-fffffffffff3',
      idempotencyKey: 'order.completed:ffffffff-ffff-4fff-8fff-fffffffffff3',
      occurredAt: new Date().toISOString(),
      payload: { customerId: marcusId },
    });

    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0].to).toBe('marcus.vance@example.com');

    // Re-publishing same event must be idempotent (no duplicate send)
    await eventBus.publish({
      eventType: 'order.completed',
      aggregateType: 'order',
      aggregateId: 'ffffffff-ffff-4fff-8fff-fffffffffff3',
      idempotencyKey: 'order.completed:ffffffff-ffff-4fff-8fff-fffffffffff3',
      occurredAt: new Date().toISOString(),
      payload: { customerId: marcusId },
    });
    expect(sender.sent).toHaveLength(1);

    // Two-step unsubscribe: GET inspects without mutating, POST mutates
    const token = unsub.sign(marcusId);
    const inspected = await automation.inspectUnsubscribeToken(token);
    expect(inspected).toEqual({ valid: true, unsubscribed: false });
    expect((await custRepo.findById(marcusId))?.unsubscribedAt).toBeNull();

    const executed = await automation.executeUnsubscribeToken(token);
    expect(executed).toEqual({ valid: true, unsubscribed: true });
    expect((await custRepo.findById(marcusId))?.unsubscribedAt).not.toBeNull();
    expect(await automation.inspectUnsubscribeToken('tampered.token')).toEqual({
      valid: false,
      unsubscribed: false,
    });
  });

  it('executes Insight, Outreach (HITL draft -> send), and Segment AI agents with audit logs', async () => {
    const { aiAgents, automation, sender, segments, analytics } = setup();
    const aliceId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
    const actorId = '11111111-1111-4111-8111-111111111111';

    const insightRes = await aiAgents.runCustomerInsightAgent(aliceId, actorId);
    expect(insightRes.insight.summary).toContain('Alice Chen');
    expect(insightRes.auditLog.toolCallsJson).toHaveLength(3);

    const outreachRes = await aiAgents.runOutreachAgent(aliceId, actorId, 'Thank VIP customer');
    expect(outreachRes.draft.status).toBe('DRAFT');
    // Email NOT sent until human explicitly approves
    expect(sender.sent).toHaveLength(0);

    const sent = await automation.sendApprovedEmail({
      customerId: aliceId,
      approvedByUserId: actorId,
      draftId: outreachRes.draft.id,
      subject: outreachRes.draft.subject,
      bodyHtml: outreachRes.draft.bodyHtml,
    });
    expect(sent.status).toBe('SENT');
    expect(sender.sent).toHaveLength(1);

    const segRes = await aiAgents.runSegmentAgent('VIP customers who spent $100 or more', actorId);
    expect(segRes.segmentDraft.rules.conditions.length).toBeGreaterThanOrEqual(1);
    const preview = await segments.previewRule(segRes.segmentDraft.rules);
    expect(preview.count).toBeGreaterThanOrEqual(1);

    const overview = await analytics.getOverview();
    expect(overview.totalRevenueCents).toBe(23700);
    expect(overview.repeatCustomers).toBe(1);
    expect(overview.cohorts.length).toBeGreaterThanOrEqual(1);
    expect(overview.highestOrderCents).toBe(10000);
    expect(overview.leastOrderCents).toBe(4800);
    expect(overview.highestOrders[0].orderNumber).toBe('WC-5001');
    expect(overview.leastOrders[0].orderNumber).toBe('WC-5003');
    expect(overview.topCustomers[0].name).toBe('Alice Chen');
    expect(overview.leastCustomers[0].name).toBe('Marcus Vance');
    expect(overview.dayOfWeekAnalysis).toHaveLength(7);
    expect(overview.dailyAnalysis.length).toBeGreaterThanOrEqual(1);
    expect(overview.orderValueBuckets).toHaveLength(4);
    expect(overview.topProducts.length).toBeGreaterThanOrEqual(1);

    const logs = await aiAgents.listAuditLogs();
    expect(logs).toHaveLength(3);
  });
});
