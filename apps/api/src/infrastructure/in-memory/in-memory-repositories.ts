import crypto from 'node:crypto';
import {
  AgentAuditLogEntity,
  AutomationRuleEntity,
  AutomationRunEntity,
  CommunicationLogEntity,
  ConsentHistoryEntity,
  CustomerEntity,
  CustomFieldDefinitionEntity,
  DeadLetterEventEntity,
  NoteEntity,
  OrderEntity,
  OutboxEventEntity,
  SegmentEntity,
  SyncCursorEntity,
  TagEntity,
  TemplateEntity,
  UserEntity,
  WebhookInboxEntity,
} from '../../domain/entities/types';
import {
  AuditLogRepository,
  CommunicationRepository,
  CustomerListFilter,
  CustomerRepository,
  OrderListFilter,
  OrderRepository,
  SegmentRepository,
  SyncRepository,
  UserRepository,
} from '../../application/ports/repositories.port';
import { PasswordHasher } from '../auth/crypto-services';

export class InMemoryDatabase {
  users = new Map<string, UserEntity>();
  customers = new Map<string, CustomerEntity>();
  tags = new Map<string, TagEntity>();
  customerTags = new Map<string, Set<string>>();
  notes: NoteEntity[] = [];
  customFieldDefs = new Map<string, CustomFieldDefinitionEntity>();
  customFieldValues = new Map<string, Map<string, unknown>>();
  consentHistory: ConsentHistoryEntity[] = [];
  orders = new Map<string, OrderEntity>();
  syncCursors = new Map<string, SyncCursorEntity>();
  webhookInbox = new Map<string, WebhookInboxEntity>();
  outboxEvents = new Map<string, OutboxEventEntity>();
  deadLetters = new Map<string, DeadLetterEventEntity>();
  templates = new Map<string, TemplateEntity>();
  automationRules = new Map<string, AutomationRuleEntity>();
  automationRuns = new Map<string, AutomationRunEntity>();
  communications = new Map<string, CommunicationLogEntity>();
  segments = new Map<string, SegmentEntity>();
  auditLogs: AgentAuditLogEntity[] = [];
}

export class InMemoryUserRepository implements UserRepository {
  constructor(private readonly db: InMemoryDatabase) {}

  async findByEmail(email: string): Promise<UserEntity | null> {
    const target = email.trim().toLowerCase();
    for (const u of this.db.users.values()) {
      if (u.email.toLowerCase() === target) return u;
    }
    return null;
  }

  async findById(id: string): Promise<UserEntity | null> {
    return this.db.users.get(id) ?? null;
  }

  async save(user: UserEntity): Promise<UserEntity> {
    this.db.users.set(user.id, user);
    return user;
  }
}

export class InMemoryCustomerRepository implements CustomerRepository {
  constructor(private readonly db: InMemoryDatabase) {}

  async findById(id: string): Promise<CustomerEntity | null> {
    return this.db.customers.get(id) ?? null;
  }

  async findByWooId(storeId: string, wooCustomerId: number): Promise<CustomerEntity | null> {
    for (const c of this.db.customers.values()) {
      if (c.storeId === storeId && c.wooCustomerId === wooCustomerId) return c;
    }
    return null;
  }

  async findByEmail(storeId: string, email: string): Promise<CustomerEntity | null> {
    const norm = email.trim().toLowerCase();
    for (const c of this.db.customers.values()) {
      if (c.storeId === storeId && c.email?.toLowerCase() === norm) return c;
    }
    return null;
  }

  async list(filter: CustomerListFilter): Promise<{ items: CustomerEntity[]; total: number }> {
    let items = Array.from(this.db.customers.values());
    if (!filter.includeMerged) {
      items = items.filter((c) => !c.mergedIntoId);
    }
    if (filter.search) {
      const q = filter.search.trim().toLowerCase();
      items = items.filter(
        (c) =>
          (c.email ?? '').toLowerCase().includes(q) ||
          `${c.firstName} ${c.lastName}`.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q),
      );
    }
    if (filter.rfmSegment) {
      items = items.filter((c) => c.rfmSegment === filter.rfmSegment);
    }
    if (filter.tag) {
      const tagName = filter.tag.toLowerCase();
      items = items.filter((c) => {
        const tagIds = this.db.customerTags.get(c.id);
        if (!tagIds) return false;
        return Array.from(tagIds).some(
          (tid) => this.db.tags.get(tid)?.name.toLowerCase() === tagName,
        );
      });
    }
    items.sort((a, b) => b.ltvCents - a.ltvCents || b.createdAt.getTime() - a.createdAt.getTime());
    const page = Math.max(1, filter.page ?? 1);
    const pageSize = Math.max(1, filter.pageSize ?? 25);
    const start = (page - 1) * pageSize;
    return { items: items.slice(start, start + pageSize), total: items.length };
  }

  async listAllActive(storeId: string): Promise<CustomerEntity[]> {
    return Array.from(this.db.customers.values()).filter((c) => c.storeId === storeId);
  }

  async save(customer: CustomerEntity): Promise<CustomerEntity> {
    this.db.customers.set(customer.id, { ...customer });
    return customer;
  }

  async upsertByWooIdOrEmail(
    data: Partial<CustomerEntity> & { storeId: string },
  ): Promise<CustomerEntity> {
    let existing: CustomerEntity | null = null;
    if (data.wooCustomerId) {
      existing = await this.findByWooId(data.storeId, data.wooCustomerId);
    }
    if (!existing && data.email) {
      existing = await this.findByEmail(data.storeId, data.email);
    }
    const now = new Date();
    const entity: CustomerEntity = {
      id: existing?.id ?? crypto.randomUUID(),
      storeId: data.storeId,
      wooCustomerId: data.wooCustomerId ?? existing?.wooCustomerId ?? null,
      email: data.email ?? existing?.email ?? null,
      firstName: data.firstName ?? existing?.firstName ?? '',
      lastName: data.lastName ?? existing?.lastName ?? '',
      phone: data.phone ?? existing?.phone ?? '',
      billingAddress: data.billingAddress ?? existing?.billingAddress ?? null,
      shippingAddress: data.shippingAddress ?? existing?.shippingAddress ?? null,
      ltvCents: existing?.ltvCents ?? 0,
      ordersCount: existing?.ordersCount ?? 0,
      rfmRecency: existing?.rfmRecency ?? 1,
      rfmFrequency: existing?.rfmFrequency ?? 1,
      rfmMonetary: existing?.rfmMonetary ?? 1,
      rfmSegment: existing?.rfmSegment ?? 'prospect',
      marketingConsent: data.marketingConsent ?? existing?.marketingConsent ?? true,
      unsubscribedAt: existing?.unsubscribedAt ?? null,
      anonymizedAt: existing?.anonymizedAt ?? null,
      mergedIntoId: existing?.mergedIntoId ?? null,
      wooUpdatedAt: existing?.wooUpdatedAt ?? null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    return this.save(entity);
  }

  async getTagsForCustomer(customerId: string): Promise<TagEntity[]> {
    const ids = this.db.customerTags.get(customerId);
    if (!ids) return [];
    return Array.from(ids)
      .map((id) => this.db.tags.get(id))
      .filter((t): t is TagEntity => Boolean(t));
  }

  async setTagsForCustomer(customerId: string, tagNames: string[]): Promise<TagEntity[]> {
    const ids = new Set<string>();
    for (const rawName of tagNames) {
      const name = rawName.trim();
      if (!name) continue;
      let existing: TagEntity | undefined;
      for (const t of this.db.tags.values()) {
        if (t.name.toLowerCase() === name.toLowerCase()) {
          existing = t;
          break;
        }
      }
      if (!existing) {
        existing = { id: crypto.randomUUID(), name, color: '#6366f1' };
        this.db.tags.set(existing.id, existing);
      }
      ids.add(existing.id);
    }
    this.db.customerTags.set(customerId, ids);
    return this.getTagsForCustomer(customerId);
  }

  async listAllTags(): Promise<TagEntity[]> {
    return Array.from(this.db.tags.values());
  }

  async deleteTag(tagId: string): Promise<void> {
    this.db.tags.delete(tagId);
    for (const set of this.db.customerTags.values()) {
      set.delete(tagId);
    }
  }

  async addNote(note: NoteEntity): Promise<NoteEntity> {
    const author = this.db.users.get(note.authorUserId);
    const enriched = { ...note, authorName: author?.name ?? 'CRM User' };
    this.db.notes.push(enriched);
    return enriched;
  }

  async listNotes(customerId: string): Promise<NoteEntity[]> {
    return this.db.notes
      .filter((n) => n.customerId === customerId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async listCustomFieldDefinitions(): Promise<CustomFieldDefinitionEntity[]> {
    return Array.from(this.db.customFieldDefs.values());
  }

  async upsertCustomFieldDefinition(
    def: Omit<CustomFieldDefinitionEntity, 'id'>,
  ): Promise<CustomFieldDefinitionEntity> {
    for (const existing of this.db.customFieldDefs.values()) {
      if (existing.key === def.key) {
        const updated = { ...existing, ...def };
        this.db.customFieldDefs.set(existing.id, updated);
        return updated;
      }
    }
    const created: CustomFieldDefinitionEntity = { id: crypto.randomUUID(), ...def };
    this.db.customFieldDefs.set(created.id, created);
    return created;
  }

  async getCustomFieldsForCustomer(
    customerId: string,
  ): Promise<Array<{ definition: CustomFieldDefinitionEntity; value: unknown }>> {
    const map = this.db.customFieldValues.get(customerId);
    if (!map) return [];
    const results: Array<{ definition: CustomFieldDefinitionEntity; value: unknown }> = [];
    for (const [key, val] of map.entries()) {
      const def = Array.from(this.db.customFieldDefs.values()).find((d) => d.key === key);
      if (def) results.push({ definition: def, value: val });
    }
    return results;
  }

  async setCustomFieldsForCustomer(
    customerId: string,
    values: Record<string, string | number | boolean | null>,
  ): Promise<void> {
    const existing = this.db.customFieldValues.get(customerId) ?? new Map<string, unknown>();
    for (const [k, v] of Object.entries(values)) {
      if (!Array.from(this.db.customFieldDefs.values()).some((d) => d.key === k)) {
        await this.upsertCustomFieldDefinition({
          key: k,
          label: k,
          fieldType: typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : 'text',
          optionsJson: null,
        });
      }
      if (v === null) {
        existing.delete(k);
      } else {
        existing.set(k, v);
      }
    }
    this.db.customFieldValues.set(customerId, existing);
  }

  async addConsentHistory(entry: ConsentHistoryEntity): Promise<ConsentHistoryEntity> {
    this.db.consentHistory.push(entry);
    return entry;
  }

  async listConsentHistory(customerId: string): Promise<ConsentHistoryEntity[]> {
    return this.db.consentHistory
      .filter((c) => c.customerId === customerId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async mergeCustomers(primaryId: string, secondaryId: string): Promise<CustomerEntity> {
    const primary = this.db.customers.get(primaryId)!;
    const secondary = this.db.customers.get(secondaryId)!;

    for (const order of this.db.orders.values()) {
      if (order.customerId === secondaryId) {
        order.customerId = primaryId;
      }
    }
    for (const note of this.db.notes) {
      if (note.customerId === secondaryId) note.customerId = primaryId;
    }
    for (const comm of this.db.communications.values()) {
      if (comm.customerId === secondaryId) comm.customerId = primaryId;
    }
    for (const ch of this.db.consentHistory) {
      if (ch.customerId === secondaryId) ch.customerId = primaryId;
    }
    for (const run of this.db.automationRuns.values()) {
      if (run.customerId === secondaryId) run.customerId = primaryId;
    }
    const primaryFields = this.db.customFieldValues.get(primaryId) ?? new Map<string, unknown>();
    const secondaryFields = this.db.customFieldValues.get(secondaryId);
    if (secondaryFields) {
      for (const [k, v] of secondaryFields.entries()) {
        if (!primaryFields.has(k)) primaryFields.set(k, v);
      }
      this.db.customFieldValues.set(primaryId, primaryFields);
      this.db.customFieldValues.delete(secondaryId);
    }
    const primaryTags = this.db.customerTags.get(primaryId) ?? new Set<string>();
    const secondaryTags = this.db.customerTags.get(secondaryId) ?? new Set<string>();
    for (const tid of secondaryTags) primaryTags.add(tid);
    this.db.customerTags.set(primaryId, primaryTags);

    const consolidatedPrimary: CustomerEntity = {
      ...primary,
      wooCustomerId: primary.wooCustomerId ?? secondary.wooCustomerId,
      phone: primary.phone || secondary.phone,
      firstName: primary.firstName || secondary.firstName,
      lastName: primary.lastName || secondary.lastName,
      updatedAt: new Date(),
    };
    this.db.customers.set(primaryId, consolidatedPrimary);

    // Neutralize secondary stub unique keys so webhooks don't collide or revive stub
    this.db.customers.set(secondaryId, {
      ...secondary,
      wooCustomerId: null,
      email: null,
      mergedIntoId: primaryId,
      updatedAt: new Date(),
    });

    return consolidatedPrimary;
  }

  async anonymizeCustomerDeep(customerId: string, redactedEmail: string): Promise<void> {
    const c = this.db.customers.get(customerId);
    if (!c) return;
    this.db.customers.set(customerId, {
      ...c,
      wooCustomerId: null,
      email: redactedEmail,
      firstName: 'Anonymized',
      lastName: 'Customer',
      phone: '',
      billingAddress: null,
      shippingAddress: null,
      marketingConsent: false,
      anonymizedAt: new Date(),
      updatedAt: new Date(),
    });
    for (const n of this.db.notes) {
      if (n.customerId === customerId) n.body = '[REDACTED VIA GDPR DELETE]';
    }
    this.db.customFieldValues.delete(customerId);
  }
}

export class InMemoryOrderRepository implements OrderRepository {
  constructor(private readonly db: InMemoryDatabase) {}

  async findById(id: string): Promise<OrderEntity | null> {
    return this.db.orders.get(id) ?? null;
  }

  async findByWooId(storeId: string, wooOrderId: number): Promise<OrderEntity | null> {
    for (const o of this.db.orders.values()) {
      if (o.storeId === storeId && o.wooOrderId === wooOrderId) return o;
    }
    return null;
  }

  async list(filter: OrderListFilter): Promise<{ items: OrderEntity[]; total: number }> {
    let items = Array.from(this.db.orders.values());
    if (filter.status) {
      items = items.filter((o) => o.status === filter.status);
    }
    if (filter.customerId) {
      items = items.filter((o) => o.customerId === filter.customerId);
    }
    if (filter.search) {
      const q = filter.search.trim().toLowerCase();
      items = items.filter(
        (o) =>
          o.orderNumber.toLowerCase().includes(q) ||
          String(o.wooOrderId).includes(q) ||
          o.status.toLowerCase().includes(q),
      );
    }
    items.sort((a, b) => b.wooCreatedAt.getTime() - a.wooCreatedAt.getTime());
    const page = Math.max(1, filter.page ?? 1);
    const pageSize = Math.max(1, filter.pageSize ?? 25);
    const start = (page - 1) * pageSize;
    return { items: items.slice(start, start + pageSize), total: items.length };
  }

  async listByCustomerId(customerId: string): Promise<OrderEntity[]> {
    return Array.from(this.db.orders.values())
      .filter((o) => o.customerId === customerId)
      .sort((a, b) => b.wooCreatedAt.getTime() - a.wooCreatedAt.getTime());
  }

  async listAllNonDeleted(storeId: string): Promise<OrderEntity[]> {
    return Array.from(this.db.orders.values()).filter((o) => o.storeId === storeId && !o.deletedAt);
  }

  async saveOrderGraph(order: OrderEntity): Promise<OrderEntity> {
    this.db.orders.set(order.id, { ...order });
    return order;
  }

  async addShipment(shipment: {
    id: string;
    orderId: string;
    carrier: string;
    trackingNumber: string;
    trackingUrl: string;
    shippedAt: Date;
  }): Promise<void> {
    const order = this.db.orders.get(shipment.orderId);
    if (!order) return;
    order.shipments = [...(order.shipments ?? []), shipment];
    order.updatedAt = new Date();
  }
}

export class InMemorySyncRepository implements SyncRepository {
  constructor(private readonly db: InMemoryDatabase) {}

  async getCursor(storeId: string, resource: string): Promise<SyncCursorEntity | null> {
    return this.db.syncCursors.get(`${storeId}:${resource}`) ?? null;
  }

  async upsertCursor(cursor: SyncCursorEntity): Promise<SyncCursorEntity> {
    this.db.syncCursors.set(cursor.id, { ...cursor });
    return cursor;
  }

  async insertWebhookInboxIfNew(
    entry: WebhookInboxEntity,
  ): Promise<{ inserted: boolean; record: WebhookInboxEntity }> {
    for (const existing of this.db.webhookInbox.values()) {
      if (existing.deliveryId === entry.deliveryId) {
        return { inserted: false, record: existing };
      }
    }
    this.db.webhookInbox.set(entry.id, { ...entry });
    return { inserted: true, record: entry };
  }

  async updateWebhookInboxStatus(
    id: string,
    status: WebhookInboxEntity['status'],
    errorMessage?: string | null,
  ): Promise<void> {
    const row = this.db.webhookInbox.get(id);
    if (!row) return;
    row.status = status;
    row.attempts += 1;
    row.errorMessage = errorMessage ?? null;
    if (status === 'PROCESSED') row.processedAt = new Date();
  }

  async listStalePendingWebhooks(olderThan: Date): Promise<WebhookInboxEntity[]> {
    return Array.from(this.db.webhookInbox.values()).filter(
      (w) => (w.status === 'PENDING' || w.status === 'ENQUEUE_FAILED') && w.createdAt <= olderThan,
    );
  }

  async listWebhookInbox(limit = 100): Promise<WebhookInboxEntity[]> {
    return Array.from(this.db.webhookInbox.values())
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }

  async findWebhookInboxById(id: string): Promise<WebhookInboxEntity | null> {
    return this.db.webhookInbox.get(id) ?? null;
  }

  async enqueueOutboxEvent(event: OutboxEventEntity): Promise<void> {
    for (const existing of this.db.outboxEvents.values()) {
      if (existing.idempotencyKey === event.idempotencyKey) return;
    }
    this.db.outboxEvents.set(event.id, { ...event });
  }

  async listPendingOutboxEvents(limit = 50): Promise<OutboxEventEntity[]> {
    return Array.from(this.db.outboxEvents.values())
      .filter((e) => e.status === 'PENDING')
      .slice(0, limit);
  }

  async markOutboxPublished(id: string): Promise<void> {
    const ev = this.db.outboxEvents.get(id);
    if (ev) {
      ev.status = 'PUBLISHED';
      ev.publishedAt = new Date();
    }
  }

  async markOutboxFailed(id: string): Promise<void> {
    const ev = this.db.outboxEvents.get(id);
    if (ev) {
      ev.status = 'FAILED';
      ev.attempts += 1;
    }
  }

  async recordDeadLetter(dlq: DeadLetterEventEntity): Promise<DeadLetterEventEntity> {
    this.db.deadLetters.set(dlq.id, { ...dlq });
    return dlq;
  }

  async listDeadLetters(): Promise<DeadLetterEventEntity[]> {
    return Array.from(this.db.deadLetters.values()).sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
  }

  async findDeadLetterById(id: string): Promise<DeadLetterEventEntity | null> {
    return this.db.deadLetters.get(id) ?? null;
  }

  async markDeadLetterReplayed(id: string): Promise<DeadLetterEventEntity> {
    const dlq = this.db.deadLetters.get(id)!;
    dlq.status = 'REPLAYED';
    dlq.replayCount += 1;
    dlq.replayedAt = new Date();
    return dlq;
  }

  async scrubCustomerPayloads(
    customerId: string,
    wooCustomerId: number | null,
    email: string | null,
  ): Promise<void> {
    const targetEmail = email?.trim().toLowerCase() ?? null;
    const matchesTarget = (payload: Record<string, unknown>, topic?: string): boolean => {
      if (wooCustomerId && payload.customer_id === wooCustomerId) return true;
      if (wooCustomerId && topic?.startsWith('customer.') && payload.id === wooCustomerId) {
        return true;
      }
      const pEmail = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : null;
      const bEmail =
        payload.billing && typeof (payload.billing as Record<string, unknown>).email === 'string'
          ? String((payload.billing as Record<string, unknown>).email)
              .trim()
              .toLowerCase()
          : null;
      if (targetEmail && (pEmail === targetEmail || bEmail === targetEmail)) return true;
      if (payload.customerId === customerId) return true;
      return false;
    };

    for (const w of this.db.webhookInbox.values()) {
      if (matchesTarget(w.payload, w.topic)) {
        w.payload = { redacted: true, gdprCustomerId: customerId };
      }
    }
    for (const o of this.db.outboxEvents.values()) {
      if (o.aggregateId === customerId || matchesTarget(o.payload)) {
        o.payload = { redacted: true, gdprCustomerId: customerId };
      }
    }
    for (const d of this.db.deadLetters.values()) {
      if (matchesTarget(d.payload, d.topicOrJob)) {
        d.payload = { redacted: true, gdprCustomerId: customerId };
      }
    }
  }
}

export class InMemoryCommunicationRepository implements CommunicationRepository {
  constructor(private readonly db: InMemoryDatabase) {}

  async listTemplates(): Promise<TemplateEntity[]> {
    return Array.from(this.db.templates.values());
  }

  async findTemplateById(id: string): Promise<TemplateEntity | null> {
    return this.db.templates.get(id) ?? null;
  }

  async findTemplateByName(name: string): Promise<TemplateEntity | null> {
    for (const t of this.db.templates.values()) {
      if (t.name === name) return t;
    }
    return null;
  }

  async saveTemplate(template: TemplateEntity): Promise<TemplateEntity> {
    this.db.templates.set(template.id, { ...template });
    return template;
  }

  async listAutomationRules(): Promise<AutomationRuleEntity[]> {
    return Array.from(this.db.automationRules.values());
  }

  async findAutomationRuleById(id: string): Promise<AutomationRuleEntity | null> {
    return this.db.automationRules.get(id) ?? null;
  }

  async saveAutomationRule(rule: AutomationRuleEntity): Promise<AutomationRuleEntity> {
    this.db.automationRules.set(rule.id, { ...rule });
    return rule;
  }

  async createAutomationRunIfNew(
    run: AutomationRunEntity,
  ): Promise<{ created: boolean; run: AutomationRunEntity }> {
    for (const existing of this.db.automationRuns.values()) {
      if (existing.idempotencyKey === run.idempotencyKey) {
        return { created: false, run: existing };
      }
    }
    this.db.automationRuns.set(run.id, { ...run });
    return { created: true, run };
  }

  async findAutomationRunById(id: string): Promise<AutomationRunEntity | null> {
    return this.db.automationRuns.get(id) ?? null;
  }

  async updateAutomationRunStatus(
    id: string,
    status: AutomationRunEntity['status'],
  ): Promise<void> {
    const run = this.db.automationRuns.get(id);
    if (run) {
      run.status = status;
      run.executedAt = new Date();
    }
  }

  async cancelPendingRunsForCustomer(customerId: string): Promise<void> {
    for (const run of this.db.automationRuns.values()) {
      if (run.customerId === customerId && run.status === 'PENDING') {
        run.status = 'CANCELLED';
      }
    }
  }

  async saveCommunicationLog(log: CommunicationLogEntity): Promise<CommunicationLogEntity> {
    this.db.communications.set(log.id, { ...log });
    return log;
  }

  async findCommunicationLogById(id: string): Promise<CommunicationLogEntity | null> {
    return this.db.communications.get(id) ?? null;
  }

  async listCommunicationsByCustomer(customerId: string): Promise<CommunicationLogEntity[]> {
    return Array.from(this.db.communications.values())
      .filter((c) => c.customerId === customerId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async scrubCustomerCommunications(customerId: string): Promise<void> {
    for (const comm of this.db.communications.values()) {
      if (comm.customerId === customerId) {
        comm.subject = '[REDACTED VIA GDPR DELETE]';
        comm.bodyHtml = '<p>[REDACTED VIA GDPR DELETE]</p>';
      }
    }
  }
}

export class InMemorySegmentRepository implements SegmentRepository {
  constructor(private readonly db: InMemoryDatabase) {}

  async list(): Promise<SegmentEntity[]> {
    return Array.from(this.db.segments.values());
  }

  async findById(id: string): Promise<SegmentEntity | null> {
    return this.db.segments.get(id) ?? null;
  }

  async save(segment: SegmentEntity): Promise<SegmentEntity> {
    this.db.segments.set(segment.id, { ...segment });
    return segment;
  }

  async delete(id: string): Promise<void> {
    this.db.segments.delete(id);
  }
}

export class InMemoryAuditLogRepository implements AuditLogRepository {
  constructor(private readonly db: InMemoryDatabase) {}

  async save(entry: AgentAuditLogEntity): Promise<AgentAuditLogEntity> {
    this.db.auditLogs.unshift(entry);
    return entry;
  }

  async list(limit = 50): Promise<AgentAuditLogEntity[]> {
    return this.db.auditLogs.slice(0, limit);
  }

  async scrubCustomerAuditLogs(customerId: string): Promise<void> {
    for (const log of this.db.auditLogs) {
      if (log.customerId === customerId) {
        log.inputJson = { redacted: true };
        log.toolCallsJson = [];
        log.outputJson = { redacted: true };
      }
    }
  }
}

export function seedInMemoryDatabase(db: InMemoryDatabase, storeId: string): void {
  const hasher = new PasswordHasher();
  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? 'admin@crm-demo.local';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? 'ChangeMeAdmin123!';
  const agentEmail = process.env.SEED_AGENT_EMAIL ?? 'agent@crm-demo.local';
  const agentPassword = process.env.SEED_AGENT_PASSWORD ?? 'ChangeMeAgent123!';

  const adminId = '11111111-1111-4111-8111-111111111111';
  const agentId = '22222222-2222-4222-8222-222222222222';
  db.users.set(adminId, {
    id: adminId,
    email: adminEmail,
    passwordHash: hasher.hash(adminPassword),
    name: 'Nian Admin',
    role: 'admin',
    createdAt: new Date(),
  });
  db.users.set(agentId, {
    id: agentId,
    email: agentEmail,
    passwordHash: hasher.hash(agentPassword),
    name: 'Sam Agent',
    role: 'agent',
    createdAt: new Date(),
  });

  // Templates
  const tWelcome = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  const tShipped = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
  const tWinback = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
  const tReview = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4';
  const now = new Date();

  db.templates.set(tWelcome, {
    id: tWelcome,
    name: 'First Purchase Thank-You',
    channel: 'email',
    subject: 'Welcome {{customer.firstName}}! Thank you for order #{{order.orderNumber}}',
    bodyHtml:
      '<h2>Thank you, {{customer.firstName}}!</h2><p>We received your first order <strong>#{{order.orderNumber}}</strong> ({{order.totalFormatted}}).</p><p><a href="{{unsubscribeUrl}}">Unsubscribe</a></p>',
    createdAt: now,
    updatedAt: now,
  });
  db.templates.set(tShipped, {
    id: tShipped,
    name: 'Order Shipped Notification',
    channel: 'email',
    subject: 'Your order #{{order.orderNumber}} has shipped via {{shipment.carrier}}',
    bodyHtml:
      '<p>Hi {{customer.firstName}},</p><p>Great news! Order <strong>#{{order.orderNumber}}</strong> shipped via <strong>{{shipment.carrier}}</strong>. Tracking: <code>{{shipment.trackingNumber}}</code>.</p><p><a href="{{unsubscribeUrl}}">Unsubscribe</a></p>',
    createdAt: now,
    updatedAt: now,
  });
  db.templates.set(tWinback, {
    id: tWinback,
    name: '60-Day Win-Back',
    channel: 'email',
    subject: 'We miss you, {{customer.firstName}} — fresh roast waiting',
    bodyHtml:
      '<p>Hi {{customer.firstName}},</p><p>It has been 60 days since your last visit. Come see our newest arrivals!</p><p><a href="{{unsubscribeUrl}}">Unsubscribe</a></p>',
    createdAt: now,
    updatedAt: now,
  });
  db.templates.set(tReview, {
    id: tReview,
    name: 'Post-Purchase Review Request',
    channel: 'email',
    subject: 'How was your order #{{order.orderNumber}}, {{customer.firstName}}?',
    bodyHtml:
      '<p>Hi {{customer.firstName}},</p><p>We would love your quick review on order #{{order.orderNumber}}.</p><p><a href="{{unsubscribeUrl}}">Unsubscribe</a></p>',
    createdAt: now,
    updatedAt: now,
  });

  // Automation Rules
  db.automationRules.set('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
    name: 'First Purchase Thank-You',
    triggerEvent: 'order.completed',
    conditionJson: {
      combinator: 'AND',
      conditions: [{ field: 'ordersCount', operator: 'eq', value: 1 }],
    },
    delayMinutes: 0,
    templateId: tWelcome,
    isActive: true,
    createdAt: now,
  });
  db.automationRules.set('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
    name: 'Order Shipped Notification',
    triggerEvent: 'order.shipped',
    conditionJson: null,
    delayMinutes: 0,
    templateId: tShipped,
    isActive: true,
    createdAt: now,
  });
  db.automationRules.set('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3', {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3',
    name: '60-Day Win-Back Campaign',
    triggerEvent: 'customer.inactive_60d',
    conditionJson: {
      combinator: 'AND',
      conditions: [{ field: 'marketingConsent', operator: 'eq', value: true }],
    },
    delayMinutes: 0,
    templateId: tWinback,
    isActive: true,
    createdAt: now,
  });
  db.automationRules.set('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4', {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4',
    name: '7-Day Review Request',
    triggerEvent: 'order.completed',
    conditionJson: null,
    delayMinutes: 10080,
    templateId: tReview,
    isActive: true,
    createdAt: now,
  });

  // Segments
  db.segments.set('cccccccc-cccc-4ccc-8ccc-ccccccccccc1', {
    id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
    name: 'VIP Spenders ($100+)',
    description: 'Customers with lifetime value >= $100',
    rulesJson: {
      combinator: 'AND',
      conditions: [{ field: 'ltvCents', operator: 'gte', value: 10000 }],
    },
    generatedByAi: false,
    createdAt: now,
    updatedAt: now,
  });

  // Custom field definitions
  db.customFieldDefs.set('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', {
    id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
    key: 'preferred_roast',
    label: 'Preferred Roast',
    fieldType: 'select',
    optionsJson: ['Light', 'Medium', 'Dark'],
  });
  db.customFieldDefs.set('dddddddd-dddd-4ddd-8ddd-ddddddddddd2', {
    id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',
    key: 'vip_tier',
    label: 'VIP Tier',
    fieldType: 'text',
    optionsJson: null,
  });

  // Sample customers & orders when seeding memory store
  const c1Id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
  const c2Id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';
  db.customers.set(c1Id, {
    id: c1Id,
    storeId,
    wooCustomerId: 101,
    email: 'alice.chen@example.com',
    firstName: 'Alice',
    lastName: 'Chen',
    phone: '+1-555-0101',
    billingAddress: { city: 'Seattle', country: 'US' },
    shippingAddress: { city: 'Seattle', country: 'US' },
    ltvCents: 18900,
    ordersCount: 2,
    rfmRecency: 5,
    rfmFrequency: 2,
    rfmMonetary: 3,
    rfmSegment: 'potential_loyalist',
    marketingConsent: true,
    unsubscribedAt: null,
    anonymizedAt: null,
    mergedIntoId: null,
    wooUpdatedAt: now,
    createdAt: new Date(Date.now() - 45 * 86400_000),
    updatedAt: now,
  });
  db.customers.set(c2Id, {
    id: c2Id,
    storeId,
    wooCustomerId: 102,
    email: 'marcus.vance@example.com',
    firstName: 'Marcus',
    lastName: 'Vance',
    phone: '+1-555-0102',
    billingAddress: { city: 'Denver', country: 'US' },
    shippingAddress: { city: 'Denver', country: 'US' },
    ltvCents: 4800,
    ordersCount: 1,
    rfmRecency: 4,
    rfmFrequency: 1,
    rfmMonetary: 2,
    rfmSegment: 'new_customers',
    marketingConsent: true,
    unsubscribedAt: null,
    anonymizedAt: null,
    mergedIntoId: null,
    wooUpdatedAt: now,
    createdAt: new Date(Date.now() - 10 * 86400_000),
    updatedAt: now,
  });

  db.orders.set('ffffffff-ffff-4fff-8fff-fffffffffff1', {
    id: 'ffffffff-ffff-4fff-8fff-fffffffffff1',
    storeId,
    wooOrderId: 5001,
    orderNumber: 'WC-5001',
    customerId: c1Id,
    status: 'completed',
    wooSyncStatus: 'SYNCED',
    currency: 'USD',
    totalCents: 10000,
    refundedCents: 0,
    wooCreatedAt: new Date(Date.now() - 35 * 86400_000),
    wooUpdatedAt: new Date(Date.now() - 34 * 86400_000),
    deletedAt: null,
    canonicalHash: 'seed-hash-5001',
    createdAt: new Date(Date.now() - 35 * 86400_000),
    updatedAt: now,
    items: [
      {
        id: 'item-1',
        orderId: 'ffffffff-ffff-4fff-8fff-fffffffffff1',
        wooProductId: 1,
        sku: 'ESP-001',
        name: 'Artisan Espresso Blend',
        quantity: 2,
        totalCents: 4800,
      },
      {
        id: 'item-2',
        orderId: 'ffffffff-ffff-4fff-8fff-fffffffffff1',
        wooProductId: 2,
        sku: 'DRP-002',
        name: 'Ceramic Pour-Over Dripper',
        quantity: 1,
        totalCents: 5200,
      },
    ],
    refunds: [],
    shipments: [],
    statusHistory: [
      {
        id: 'hist-1',
        orderId: 'ffffffff-ffff-4fff-8fff-fffffffffff1',
        fromStatus: 'pending',
        toStatus: 'completed',
        source: 'woocommerce_sync',
        changedAt: new Date(Date.now() - 34 * 86400_000),
      },
    ],
  });

  db.orders.set('ffffffff-ffff-4fff-8fff-fffffffffff2', {
    id: 'ffffffff-ffff-4fff-8fff-fffffffffff2',
    storeId,
    wooOrderId: 5002,
    orderNumber: 'WC-5002',
    customerId: c1Id,
    status: 'completed',
    wooSyncStatus: 'SYNCED',
    currency: 'USD',
    totalCents: 8900,
    refundedCents: 0,
    wooCreatedAt: new Date(Date.now() - 4 * 86400_000),
    wooUpdatedAt: new Date(Date.now() - 3 * 86400_000),
    deletedAt: null,
    canonicalHash: 'seed-hash-5002',
    createdAt: new Date(Date.now() - 4 * 86400_000),
    updatedAt: now,
    items: [
      {
        id: 'item-3',
        orderId: 'ffffffff-ffff-4fff-8fff-fffffffffff2',
        wooProductId: 3,
        sku: 'KTL-003',
        name: 'Precision Gooseneck Kettle',
        quantity: 1,
        totalCents: 8900,
      },
    ],
    refunds: [],
    shipments: [],
    statusHistory: [
      {
        id: 'hist-2',
        orderId: 'ffffffff-ffff-4fff-8fff-fffffffffff2',
        fromStatus: 'processing',
        toStatus: 'completed',
        source: 'woocommerce_sync',
        changedAt: new Date(Date.now() - 3 * 86400_000),
      },
    ],
  });

  db.orders.set('ffffffff-ffff-4fff-8fff-fffffffffff3', {
    id: 'ffffffff-ffff-4fff-8fff-fffffffffff3',
    storeId,
    wooOrderId: 5003,
    orderNumber: 'WC-5003',
    customerId: c2Id,
    status: 'processing',
    wooSyncStatus: 'SYNCED',
    currency: 'USD',
    totalCents: 4800,
    refundedCents: 0,
    wooCreatedAt: new Date(Date.now() - 2 * 86400_000),
    wooUpdatedAt: new Date(Date.now() - 2 * 86400_000),
    deletedAt: null,
    canonicalHash: 'seed-hash-5003',
    createdAt: new Date(Date.now() - 2 * 86400_000),
    updatedAt: now,
    items: [
      {
        id: 'item-4',
        orderId: 'ffffffff-ffff-4fff-8fff-fffffffffff3',
        wooProductId: 2,
        sku: 'DRP-002',
        name: 'Ceramic Pour-Over Dripper',
        quantity: 1,
        totalCents: 4800,
      },
    ],
    refunds: [],
    shipments: [],
    statusHistory: [
      {
        id: 'hist-3',
        orderId: 'ffffffff-ffff-4fff-8fff-fffffffffff3',
        fromStatus: 'pending',
        toStatus: 'processing',
        source: 'woocommerce_sync',
        changedAt: new Date(Date.now() - 2 * 86400_000),
      },
    ],
  });
}
