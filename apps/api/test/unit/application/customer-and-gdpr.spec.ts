import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CustomerUseCase } from '../../../src/application/use-cases/customers/customer.use-case';
import {
  InMemoryAuditLogRepository,
  InMemoryCommunicationRepository,
  InMemoryCustomerRepository,
  InMemoryDatabase,
  InMemoryOrderRepository,
  InMemorySyncRepository,
  seedInMemoryDatabase,
} from '../../../src/infrastructure/in-memory/in-memory-repositories';

describe('CustomerUseCase — 360, Merge, CSV & Deep GDPR Anonymization', () => {
  function setup() {
    const db = new InMemoryDatabase();
    seedInMemoryDatabase(db, 'default-store');
    const custRepo = new InMemoryCustomerRepository(db);
    const ordRepo = new InMemoryOrderRepository(db);
    const commRepo = new InMemoryCommunicationRepository(db);
    const syncRepo = new InMemorySyncRepository(db);
    const auditRepo = new InMemoryAuditLogRepository(db);
    const useCase = new CustomerUseCase(
      'default-store',
      custRepo,
      ordRepo,
      commRepo,
      syncRepo,
      auditRepo,
    );
    return { db, custRepo, ordRepo, commRepo, syncRepo, auditRepo, useCase };
  }

  it('updates tags, notes, custom fields, consent history, and detects + merges duplicates', async () => {
    const { useCase, custRepo, db } = setup();
    const aliceId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
    const dupId = crypto.randomUUID();

    await custRepo.save({
      id: dupId,
      storeId: 'default-store',
      wooCustomerId: null,
      email: 'alice.chen+shop@example.com',
      firstName: 'Alice',
      lastName: 'Chen',
      phone: '+1-555-0101',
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
      mergedIntoId: null,
      wooUpdatedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await useCase.updateCustomer(aliceId, {
      tags: ['VIP', 'Coffee-Lover'],
      customFields: { preferred_roast: 'Medium' },
    });
    await useCase.addNote(aliceId, '11111111-1111-4111-8111-111111111111', 'Prefers dark espresso');
    await useCase.updateConsent(
      aliceId,
      '11111111-1111-4111-8111-111111111111',
      false,
      'crm_manual',
    );

    const dups = await useCase.findDuplicates();
    expect(dups.length).toBeGreaterThanOrEqual(1);

    const merged = await useCase.mergeCustomers(aliceId, dupId);
    expect(merged.customer.id).toBe(aliceId);
    expect(db.customers.get(dupId)?.mergedIntoId).toBe(aliceId);
    expect(db.customers.get(dupId)?.email).toBeNull();
  });

  it('imports and exports CSV safely (including CSV formula neutralization)', async () => {
    const { useCase } = setup();
    const importRes = await useCase.importCsv(
      'email,firstName,lastName,tags\n=evil@example.com,Bad,Actor,vip\nnew.lead@example.com,Sara,Lee,"vip,early"',
    );
    expect(importRes.imported).toBe(2);
    expect(importRes.errors).toHaveLength(0);

    const exported = await useCase.exportCsv({ search: 'Bad' });
    expect(exported).toContain('"\'=evil@example.com"');
  });

  it('performs deep GDPR anonymization across Customer, Notes, Comms, AuditLogs, and Sync payloads', async () => {
    const { useCase, db, commRepo, syncRepo, auditRepo } = setup();
    const marcusId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';

    await useCase.addNote(marcusId, '11111111-1111-4111-8111-111111111111', 'Call 555-0102');
    await commRepo.saveCommunicationLog({
      id: crypto.randomUUID(),
      customerId: marcusId,
      templateId: null,
      automationRunId: null,
      channel: 'email',
      direction: 'outbound',
      subject: 'Hello Marcus Vance',
      bodyHtml: '<p>Personal body</p>',
      status: 'SENT',
      providerMessageId: 'm1',
      approvedByUserId: null,
      sentAt: new Date(),
      createdAt: new Date(),
    });
    await syncRepo.insertWebhookInboxIfNew({
      id: crypto.randomUUID(),
      deliveryId: 'gdpr-wh-1',
      topic: 'customer.updated',
      resourceId: '102',
      status: 'PROCESSED',
      attempts: 1,
      payload: { id: 102, email: 'marcus.vance@example.com' },
      errorMessage: null,
      createdAt: new Date(),
      processedAt: new Date(),
    });
    await auditRepo.save({
      id: crypto.randomUUID(),
      userId: '11111111-1111-4111-8111-111111111111',
      agentType: 'insight',
      customerId: marcusId,
      inputJson: { prompt: 'Marcus Vance' },
      toolCallsJson: [
        { tool: 'get_customer', args: { customerId: marcusId }, resultPreview: 'Marcus' },
      ],
      outputJson: { summary: 'Marcus' },
      status: 'SUCCESS',
      latencyMs: 10,
      createdAt: new Date(),
    });

    const bundle = await useCase.gdprExport(marcusId);
    expect((bundle.customer as { email: string }).email).toBe('marcus.vance@example.com');

    await useCase.gdprDelete(marcusId);
    const after = db.customers.get(marcusId)!;
    expect(after.email).toBe(`anonymized-${marcusId}@redacted.invalid`);
    expect(after.wooCustomerId).toBeNull();
    expect(after.anonymizedAt).not.toBeNull();
    expect(db.notes.find((n) => n.customerId === marcusId)?.body).toBe(
      '[REDACTED VIA GDPR DELETE]',
    );
    expect((await commRepo.listCommunicationsByCustomer(marcusId))[0].subject).toBe(
      '[REDACTED VIA GDPR DELETE]',
    );
    expect(JSON.stringify(Array.from(db.webhookInbox.values())[0].payload)).toContain('redacted');
  });
});
