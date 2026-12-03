import crypto from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { OrderStatus, RfmSegment, SegmentRuleAst, UserRole } from '@crm/shared';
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

export class PrismaUserRepository implements UserRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findByEmail(email: string): Promise<UserEntity | null> {
    const row = await this.prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    return row ? mapUser(row) : null;
  }

  async findById(id: string): Promise<UserEntity | null> {
    const row = await this.prisma.user.findUnique({ where: { id } });
    return row ? mapUser(row) : null;
  }

  async save(user: UserEntity): Promise<UserEntity> {
    const row = await this.prisma.user.upsert({
      where: { id: user.id },
      create: {
        id: user.id,
        email: user.email.toLowerCase(),
        passwordHash: user.passwordHash,
        name: user.name,
        role: user.role,
        createdAt: user.createdAt,
      },
      update: {
        name: user.name,
        role: user.role,
        passwordHash: user.passwordHash,
      },
    });
    return mapUser(row);
  }
}

export class PrismaCustomerRepository implements CustomerRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findById(id: string): Promise<CustomerEntity | null> {
    const row = await this.prisma.customer.findUnique({ where: { id } });
    return row ? mapCustomer(row) : null;
  }

  async findByWooId(storeId: string, wooCustomerId: number): Promise<CustomerEntity | null> {
    const row = await this.prisma.customer.findUnique({
      where: { storeId_wooCustomerId: { storeId, wooCustomerId } },
    });
    return row ? mapCustomer(row) : null;
  }

  async findByEmail(storeId: string, email: string): Promise<CustomerEntity | null> {
    const row = await this.prisma.customer.findUnique({
      where: { storeId_email: { storeId, email: email.trim().toLowerCase() } },
    });
    return row ? mapCustomer(row) : null;
  }

  async list(filter: CustomerListFilter): Promise<{ items: CustomerEntity[]; total: number }> {
    const where: Prisma.CustomerWhereInput = {};
    if (!filter.includeMerged) where.mergedIntoId = null;
    if (filter.rfmSegment) where.rfmSegment = filter.rfmSegment;
    if (filter.search) {
      const q = filter.search.trim();
      where.OR = [
        { email: { contains: q, mode: 'insensitive' } },
        { firstName: { contains: q, mode: 'insensitive' } },
        { lastName: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
      ];
    }
    if (filter.tag) {
      where.tags = {
        some: { tag: { name: { equals: filter.tag, mode: 'insensitive' } } },
      };
    }

    const page = Math.max(1, filter.page ?? 1);
    const pageSize = Math.max(1, filter.pageSize ?? 25);

    const [rows, total] = await Promise.all([
      this.prisma.customer.findMany({
        where,
        orderBy: [{ ltvCents: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.customer.count({ where }),
    ]);

    return { items: rows.map(mapCustomer), total };
  }

  async listAllActive(storeId: string): Promise<CustomerEntity[]> {
    const rows = await this.prisma.customer.findMany({ where: { storeId } });
    return rows.map(mapCustomer);
  }

  async save(customer: CustomerEntity): Promise<CustomerEntity> {
    const row = await this.prisma.customer.upsert({
      where: { id: customer.id },
      create: {
        id: customer.id,
        storeId: customer.storeId,
        wooCustomerId: customer.wooCustomerId,
        email: customer.email,
        firstName: customer.firstName,
        lastName: customer.lastName,
        phone: customer.phone,
        billingAddress: (customer.billingAddress ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        shippingAddress: (customer.shippingAddress ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        ltvCents: customer.ltvCents,
        ordersCount: customer.ordersCount,
        rfmRecency: customer.rfmRecency,
        rfmFrequency: customer.rfmFrequency,
        rfmMonetary: customer.rfmMonetary,
        rfmSegment: customer.rfmSegment,
        marketingConsent: customer.marketingConsent,
        unsubscribedAt: customer.unsubscribedAt,
        anonymizedAt: customer.anonymizedAt,
        mergedIntoId: customer.mergedIntoId,
        wooUpdatedAt: customer.wooUpdatedAt,
      },
      update: {
        wooCustomerId: customer.wooCustomerId,
        email: customer.email,
        firstName: customer.firstName,
        lastName: customer.lastName,
        phone: customer.phone,
        billingAddress: (customer.billingAddress ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        shippingAddress: (customer.shippingAddress ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        ltvCents: customer.ltvCents,
        ordersCount: customer.ordersCount,
        rfmRecency: customer.rfmRecency,
        rfmFrequency: customer.rfmFrequency,
        rfmMonetary: customer.rfmMonetary,
        rfmSegment: customer.rfmSegment,
        marketingConsent: customer.marketingConsent,
        unsubscribedAt: customer.unsubscribedAt,
        anonymizedAt: customer.anonymizedAt,
        mergedIntoId: customer.mergedIntoId,
        wooUpdatedAt: customer.wooUpdatedAt,
      },
    });
    return mapCustomer(row);
  }

  async upsertByWooIdOrEmail(
    data: Partial<CustomerEntity> & { storeId: string },
  ): Promise<CustomerEntity> {
    if (data.wooCustomerId) {
      const existing = await this.findByWooId(data.storeId, data.wooCustomerId);
      if (existing) {
        return this.save({ ...existing, ...data, updatedAt: new Date() });
      }
    }
    if (data.email) {
      const row = await this.prisma.customer.upsert({
        where: { storeId_email: { storeId: data.storeId, email: data.email } },
        create: {
          storeId: data.storeId,
          wooCustomerId: data.wooCustomerId ?? null,
          email: data.email,
          firstName: data.firstName ?? '',
          lastName: data.lastName ?? '',
          phone: data.phone ?? '',
          billingAddress: (data.billingAddress ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          shippingAddress: (data.shippingAddress ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          marketingConsent: data.marketingConsent ?? true,
        },
        update: {
          wooCustomerId: data.wooCustomerId ?? undefined,
          firstName: data.firstName ?? undefined,
          lastName: data.lastName ?? undefined,
          phone: data.phone ?? undefined,
        },
      });
      return mapCustomer(row);
    }

    const row = await this.prisma.customer.create({
      data: {
        storeId: data.storeId,
        wooCustomerId: data.wooCustomerId ?? null,
        email: null,
        firstName: data.firstName ?? '',
        lastName: data.lastName ?? '',
        phone: data.phone ?? '',
        marketingConsent: data.marketingConsent ?? false,
      },
    });
    return mapCustomer(row);
  }

  async getTagsForCustomer(customerId: string): Promise<TagEntity[]> {
    const rows = await this.prisma.customerTag.findMany({
      where: { customerId },
      include: { tag: true },
    });
    return rows.map((r) => r.tag);
  }

  async setTagsForCustomer(customerId: string, tagNames: string[]): Promise<TagEntity[]> {
    const clean = Array.from(new Set(tagNames.map((t) => t.trim()).filter(Boolean)));
    await this.prisma.$transaction(async (tx) => {
      await tx.customerTag.deleteMany({ where: { customerId } });
      for (const name of clean) {
        const tag = await tx.tag.upsert({
          where: { name },
          create: { name, color: '#6366f1' },
          update: {},
        });
        await tx.customerTag.create({ data: { customerId, tagId: tag.id } });
      }
    });
    return this.getTagsForCustomer(customerId);
  }

  async listAllTags(): Promise<TagEntity[]> {
    return this.prisma.tag.findMany({ orderBy: { name: 'asc' } });
  }

  async deleteTag(tagId: string): Promise<void> {
    await this.prisma.tag.delete({ where: { id: tagId } });
  }

  async addNote(note: NoteEntity): Promise<NoteEntity> {
    const row = await this.prisma.note.create({
      data: {
        id: note.id,
        customerId: note.customerId,
        authorUserId: note.authorUserId,
        body: note.body,
        createdAt: note.createdAt,
      },
      include: { author: true },
    });
    return {
      id: row.id,
      customerId: row.customerId,
      authorUserId: row.authorUserId,
      authorName: row.author.name,
      body: row.body,
      createdAt: row.createdAt,
    };
  }

  async listNotes(customerId: string): Promise<NoteEntity[]> {
    const rows = await this.prisma.note.findMany({
      where: { customerId },
      include: { author: true },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => ({
      id: r.id,
      customerId: r.customerId,
      authorUserId: r.authorUserId,
      authorName: r.author.name,
      body: r.body,
      createdAt: r.createdAt,
    }));
  }

  async listCustomFieldDefinitions(): Promise<CustomFieldDefinitionEntity[]> {
    const rows = await this.prisma.customFieldDefinition.findMany({ orderBy: { key: 'asc' } });
    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      label: r.label,
      fieldType: r.fieldType as CustomFieldDefinitionEntity['fieldType'],
      optionsJson: (r.optionsJson as string[] | null) ?? null,
    }));
  }

  async upsertCustomFieldDefinition(
    def: Omit<CustomFieldDefinitionEntity, 'id'>,
  ): Promise<CustomFieldDefinitionEntity> {
    const row = await this.prisma.customFieldDefinition.upsert({
      where: { key: def.key },
      create: {
        key: def.key,
        label: def.label,
        fieldType: def.fieldType,
        optionsJson: (def.optionsJson ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      },
      update: {
        label: def.label,
        fieldType: def.fieldType,
        optionsJson: (def.optionsJson ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      },
    });
    return {
      id: row.id,
      key: row.key,
      label: row.label,
      fieldType: row.fieldType as CustomFieldDefinitionEntity['fieldType'],
      optionsJson: (row.optionsJson as string[] | null) ?? null,
    };
  }

  async getCustomFieldsForCustomer(
    customerId: string,
  ): Promise<Array<{ definition: CustomFieldDefinitionEntity; value: unknown }>> {
    const rows = await this.prisma.customFieldValue.findMany({
      where: { customerId },
      include: { definition: true },
    });
    return rows.map((r) => ({
      definition: {
        id: r.definition.id,
        key: r.definition.key,
        label: r.definition.label,
        fieldType: r.definition.fieldType as CustomFieldDefinitionEntity['fieldType'],
        optionsJson: (r.definition.optionsJson as string[] | null) ?? null,
      },
      value: r.valueJson,
    }));
  }

  async setCustomFieldsForCustomer(
    customerId: string,
    values: Record<string, string | number | boolean | null>,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      for (const [key, val] of Object.entries(values)) {
        const def = await tx.customFieldDefinition.upsert({
          where: { key },
          create: {
            key,
            label: key,
            fieldType:
              typeof val === 'number' ? 'number' : typeof val === 'boolean' ? 'boolean' : 'text',
          },
          update: {},
        });
        if (val === null) {
          await tx.customFieldValue.deleteMany({ where: { customerId, definitionId: def.id } });
        } else {
          await tx.customFieldValue.upsert({
            where: { customerId_definitionId: { customerId, definitionId: def.id } },
            create: { customerId, definitionId: def.id, valueJson: val as Prisma.InputJsonValue },
            update: { valueJson: val as Prisma.InputJsonValue },
          });
        }
      }
    });
  }

  async addConsentHistory(entry: ConsentHistoryEntity): Promise<ConsentHistoryEntity> {
    const row = await this.prisma.consentHistory.create({ data: entry });
    return row;
  }

  async listConsentHistory(customerId: string): Promise<ConsentHistoryEntity[]> {
    return this.prisma.consentHistory.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async mergeCustomers(primaryId: string, secondaryId: string): Promise<CustomerEntity> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const primary = await tx.customer.findUniqueOrThrow({ where: { id: primaryId } });
      const secondary = await tx.customer.findUniqueOrThrow({ where: { id: secondaryId } });

      await tx.order.updateMany({
        where: { customerId: secondaryId },
        data: { customerId: primaryId },
      });
      await tx.note.updateMany({
        where: { customerId: secondaryId },
        data: { customerId: primaryId },
      });
      await tx.communicationLog.updateMany({
        where: { customerId: secondaryId },
        data: { customerId: primaryId },
      });
      await tx.consentHistory.updateMany({
        where: { customerId: secondaryId },
        data: { customerId: primaryId },
      });
      await tx.automationRun.updateMany({
        where: { customerId: secondaryId },
        data: { customerId: primaryId },
      });
      const secFields = await tx.customFieldValue.findMany({ where: { customerId: secondaryId } });
      for (const sf of secFields) {
        const existingPrimary = await tx.customFieldValue.findUnique({
          where: {
            customerId_definitionId: { customerId: primaryId, definitionId: sf.definitionId },
          },
        });
        if (!existingPrimary) {
          await tx.customFieldValue.update({
            where: { id: sf.id },
            data: { customerId: primaryId },
          });
        }
      }

      const secTags = await tx.customerTag.findMany({ where: { customerId: secondaryId } });
      for (const st of secTags) {
        await tx.customerTag.upsert({
          where: { customerId_tagId: { customerId: primaryId, tagId: st.tagId } },
          create: { customerId: primaryId, tagId: st.tagId },
          update: {},
        });
      }

      // Clear secondary unique identifiers first to avoid unique conflicts when copying wooCustomerId
      await tx.customer.update({
        where: { id: secondaryId },
        data: { wooCustomerId: null, email: null, mergedIntoId: primaryId },
      });

      return tx.customer.update({
        where: { id: primaryId },
        data: {
          wooCustomerId: primary.wooCustomerId ?? secondary.wooCustomerId,
          phone: primary.phone || secondary.phone,
          firstName: primary.firstName || secondary.firstName,
          lastName: primary.lastName || secondary.lastName,
        },
      });
    });

    return mapCustomer(updated);
  }

  async anonymizeCustomerDeep(customerId: string, redactedEmail: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.customer.update({
        where: { id: customerId },
        data: {
          wooCustomerId: null,
          email: redactedEmail,
          firstName: 'Anonymized',
          lastName: 'Customer',
          phone: '',
          billingAddress: Prisma.JsonNull,
          shippingAddress: Prisma.JsonNull,
          marketingConsent: false,
          anonymizedAt: new Date(),
        },
      });
      await tx.note.updateMany({
        where: { customerId },
        data: { body: '[REDACTED VIA GDPR DELETE]' },
      });
      await tx.customFieldValue.deleteMany({ where: { customerId } });
    });
  }
}

export class PrismaOrderRepository implements OrderRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findById(id: string): Promise<OrderEntity | null> {
    const row = await this.prisma.order.findUnique({
      where: { id },
      include: { items: true, refunds: true, shipments: true, statusHistory: true },
    });
    return row ? mapOrder(row) : null;
  }

  async findByWooId(storeId: string, wooOrderId: number): Promise<OrderEntity | null> {
    const row = await this.prisma.order.findUnique({
      where: { storeId_wooOrderId: { storeId, wooOrderId } },
      include: { items: true, refunds: true, shipments: true, statusHistory: true },
    });
    return row ? mapOrder(row) : null;
  }

  async list(filter: OrderListFilter): Promise<{ items: OrderEntity[]; total: number }> {
    const where: Prisma.OrderWhereInput = {};
    if (filter.status) where.status = filter.status;
    if (filter.customerId) where.customerId = filter.customerId;
    if (filter.search) {
      const q = filter.search.trim();
      where.OR = [
        { orderNumber: { contains: q, mode: 'insensitive' } },
        { status: { contains: q, mode: 'insensitive' } },
      ];
    }

    const page = Math.max(1, filter.page ?? 1);
    const pageSize = Math.max(1, filter.pageSize ?? 25);

    const [rows, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: { items: true, refunds: true, shipments: true, statusHistory: true },
        orderBy: { wooCreatedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.order.count({ where }),
    ]);
    return { items: rows.map(mapOrder), total };
  }

  async listByCustomerId(customerId: string): Promise<OrderEntity[]> {
    const rows = await this.prisma.order.findMany({
      where: { customerId },
      include: { items: true, refunds: true, shipments: true, statusHistory: true },
      orderBy: { wooCreatedAt: 'desc' },
    });
    return rows.map(mapOrder);
  }

  async listAllNonDeleted(storeId: string): Promise<OrderEntity[]> {
    const rows = await this.prisma.order.findMany({
      where: { storeId, deletedAt: null },
      include: { items: true, refunds: true, shipments: true, statusHistory: true },
    });
    return rows.map(mapOrder);
  }

  async saveOrderGraph(order: OrderEntity): Promise<OrderEntity> {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.order.upsert({
        where: { id: order.id },
        create: {
          id: order.id,
          storeId: order.storeId,
          wooOrderId: order.wooOrderId,
          orderNumber: order.orderNumber,
          customerId: order.customerId,
          status: order.status,
          wooSyncStatus: order.wooSyncStatus,
          currency: order.currency,
          totalCents: order.totalCents,
          refundedCents: order.refundedCents,
          wooCreatedAt: order.wooCreatedAt,
          wooUpdatedAt: order.wooUpdatedAt,
          deletedAt: order.deletedAt,
          canonicalHash: order.canonicalHash,
        },
        update: {
          customerId: order.customerId,
          status: order.status,
          wooSyncStatus: order.wooSyncStatus,
          totalCents: order.totalCents,
          refundedCents: order.refundedCents,
          wooUpdatedAt: order.wooUpdatedAt,
          deletedAt: order.deletedAt,
          canonicalHash: order.canonicalHash,
        },
      });

      if (order.items) {
        await tx.orderItem.deleteMany({ where: { orderId: order.id } });
        if (order.items.length > 0) {
          await tx.orderItem.createMany({
            data: order.items.map((i) => ({
              id: i.id,
              orderId: order.id,
              wooProductId: i.wooProductId,
              sku: i.sku,
              name: i.name,
              quantity: i.quantity,
              totalCents: i.totalCents,
            })),
          });
        }
      }

      if (order.refunds) {
        await tx.refund.deleteMany({ where: { orderId: order.id } });
        if (order.refunds.length > 0) {
          await tx.refund.createMany({
            data: order.refunds.map((r) => ({
              id: r.id,
              orderId: order.id,
              wooRefundId: r.wooRefundId,
              amountCents: r.amountCents,
              reason: r.reason,
              createdAt: r.createdAt,
            })),
          });
        }
      }

      if (order.statusHistory) {
        for (const h of order.statusHistory) {
          await tx.orderStatusHistory.upsert({
            where: { id: h.id },
            create: {
              id: h.id,
              orderId: order.id,
              fromStatus: h.fromStatus,
              toStatus: h.toStatus,
              source: h.source,
              changedAt: h.changedAt,
            },
            update: {},
          });
        }
      }

      return tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: { items: true, refunds: true, shipments: true, statusHistory: true },
      });
    });
    return mapOrder(row);
  }

  async addShipment(shipment: {
    id: string;
    orderId: string;
    carrier: string;
    trackingNumber: string;
    trackingUrl: string;
    shippedAt: Date;
  }): Promise<void> {
    await this.prisma.shipment.create({ data: shipment });
  }
}

export class PrismaSyncRepository implements SyncRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async getCursor(storeId: string, resource: string): Promise<SyncCursorEntity | null> {
    const row = await this.prisma.syncCursor.findUnique({
      where: { id: `${storeId}:${resource}` },
    });
    return row ? (row as SyncCursorEntity) : null;
  }

  async upsertCursor(cursor: SyncCursorEntity): Promise<SyncCursorEntity> {
    const row = await this.prisma.syncCursor.upsert({
      where: { id: cursor.id },
      create: cursor,
      update: {
        lastPage: cursor.lastPage,
        lastSyncedAt: cursor.lastSyncedAt,
        lastReconcileAt: cursor.lastReconcileAt,
        status: cursor.status,
      },
    });
    return row as SyncCursorEntity;
  }

  async insertWebhookInboxIfNew(
    entry: WebhookInboxEntity,
  ): Promise<{ inserted: boolean; record: WebhookInboxEntity }> {
    const existing = await this.prisma.webhookInbox.findUnique({
      where: { deliveryId: entry.deliveryId },
    });
    if (existing) {
      return { inserted: false, record: mapWebhookInbox(existing) };
    }
    try {
      const created = await this.prisma.webhookInbox.create({
        data: {
          id: entry.id,
          deliveryId: entry.deliveryId,
          topic: entry.topic,
          resourceId: entry.resourceId,
          status: entry.status,
          attempts: entry.attempts,
          payload: entry.payload as Prisma.InputJsonValue,
          errorMessage: entry.errorMessage,
          createdAt: entry.createdAt,
        },
      });
      return { inserted: true, record: mapWebhookInbox(created) };
    } catch {
      const raced = await this.prisma.webhookInbox.findUniqueOrThrow({
        where: { deliveryId: entry.deliveryId },
      });
      return { inserted: false, record: mapWebhookInbox(raced) };
    }
  }

  async updateWebhookInboxStatus(
    id: string,
    status: WebhookInboxEntity['status'],
    errorMessage?: string | null,
  ): Promise<void> {
    await this.prisma.webhookInbox.update({
      where: { id },
      data: {
        status,
        attempts: { increment: 1 },
        errorMessage: errorMessage ?? null,
        processedAt: status === 'PROCESSED' ? new Date() : undefined,
      },
    });
  }

  async listStalePendingWebhooks(olderThan: Date): Promise<WebhookInboxEntity[]> {
    const rows = await this.prisma.webhookInbox.findMany({
      where: {
        status: { in: ['PENDING', 'ENQUEUE_FAILED'] },
        createdAt: { lte: olderThan },
      },
    });
    return rows.map(mapWebhookInbox);
  }

  async listWebhookInbox(limit = 100): Promise<WebhookInboxEntity[]> {
    const rows = await this.prisma.webhookInbox.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(mapWebhookInbox);
  }

  async findWebhookInboxById(id: string): Promise<WebhookInboxEntity | null> {
    const row = await this.prisma.webhookInbox.findUnique({ where: { id } });
    return row ? mapWebhookInbox(row) : null;
  }

  async enqueueOutboxEvent(event: OutboxEventEntity): Promise<void> {
    await this.prisma.outboxEvent.upsert({
      where: { idempotencyKey: event.idempotencyKey },
      create: {
        id: event.id,
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
        eventType: event.eventType,
        payload: event.payload as Prisma.InputJsonValue,
        idempotencyKey: event.idempotencyKey,
        status: event.status,
        attempts: event.attempts,
      },
      update: {},
    });
  }

  async listPendingOutboxEvents(limit = 50): Promise<OutboxEventEntity[]> {
    const rows = await this.prisma.outboxEvent.findMany({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
    return rows.map((r) => ({
      ...r,
      payload: r.payload as Record<string, unknown>,
      status: r.status as OutboxEventEntity['status'],
    }));
  }

  async markOutboxPublished(id: string): Promise<void> {
    await this.prisma.outboxEvent.update({
      where: { id },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });
  }

  async markOutboxFailed(id: string): Promise<void> {
    await this.prisma.outboxEvent.update({
      where: { id },
      data: { status: 'FAILED', attempts: { increment: 1 } },
    });
  }

  async recordDeadLetter(dlq: DeadLetterEventEntity): Promise<DeadLetterEventEntity> {
    const row = await this.prisma.deadLetterEvent.create({
      data: {
        id: dlq.id,
        source: dlq.source,
        topicOrJob: dlq.topicOrJob,
        idempotencyKey: dlq.idempotencyKey,
        payload: dlq.payload as Prisma.InputJsonValue,
        errorMessage: dlq.errorMessage,
        stackTrace: dlq.stackTrace,
        status: dlq.status,
        replayCount: dlq.replayCount,
      },
    });
    return mapDlq(row);
  }

  async listDeadLetters(): Promise<DeadLetterEventEntity[]> {
    const rows = await this.prisma.deadLetterEvent.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(mapDlq);
  }

  async findDeadLetterById(id: string): Promise<DeadLetterEventEntity | null> {
    const row = await this.prisma.deadLetterEvent.findUnique({ where: { id } });
    return row ? mapDlq(row) : null;
  }

  async markDeadLetterReplayed(id: string): Promise<DeadLetterEventEntity> {
    const row = await this.prisma.deadLetterEvent.update({
      where: { id },
      data: {
        status: 'REPLAYED',
        replayCount: { increment: 1 },
        replayedAt: new Date(),
      },
    });
    return mapDlq(row);
  }

  async scrubCustomerPayloads(
    customerId: string,
    wooCustomerId: number | null,
    email: string | null,
  ): Promise<void> {
    await this.prisma.outboxEvent.updateMany({
      where: { aggregateId: customerId },
      data: { payload: { redacted: true, gdprCustomerId: customerId } },
    });

    const targetEmail = email?.trim().toLowerCase() ?? null;
    const matchesStructured = (payload: Prisma.JsonValue, topic: string): boolean => {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
      const obj = payload as Record<string, unknown>;
      if (wooCustomerId && obj.customer_id === wooCustomerId) return true;
      if (wooCustomerId && topic.startsWith('customer.') && obj.id === wooCustomerId) return true;
      const pEmail = typeof obj.email === 'string' ? obj.email.trim().toLowerCase() : null;
      const billing = obj.billing as Record<string, unknown> | undefined;
      const bEmail =
        billing && typeof billing.email === 'string' ? billing.email.trim().toLowerCase() : null;
      if (targetEmail && (pEmail === targetEmail || bEmail === targetEmail)) return true;
      return obj.customerId === customerId;
    };

    let cursorId: string | undefined;
    while (true) {
      const batch = await this.prisma.webhookInbox.findMany({
        take: 200,
        ...(cursorId ? { skip: 1, cursor: { id: cursorId } } : {}),
        orderBy: { id: 'asc' },
      });
      if (batch.length === 0) break;
      for (const w of batch) {
        if (matchesStructured(w.payload, w.topic)) {
          await this.prisma.webhookInbox.update({
            where: { id: w.id },
            data: { payload: { redacted: true, gdprCustomerId: customerId } },
          });
        }
      }
      cursorId = batch[batch.length - 1].id;
    }

    let dlqCursor: string | undefined;
    while (true) {
      const batch = await this.prisma.deadLetterEvent.findMany({
        take: 200,
        ...(dlqCursor ? { skip: 1, cursor: { id: dlqCursor } } : {}),
        orderBy: { id: 'asc' },
      });
      if (batch.length === 0) break;
      for (const d of batch) {
        if (matchesStructured(d.payload, d.topicOrJob)) {
          await this.prisma.deadLetterEvent.update({
            where: { id: d.id },
            data: { payload: { redacted: true, gdprCustomerId: customerId } },
          });
        }
      }
      dlqCursor = batch[batch.length - 1].id;
    }
  }
}

export class PrismaCommunicationRepository implements CommunicationRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listTemplates(): Promise<TemplateEntity[]> {
    const rows = await this.prisma.template.findMany({ orderBy: { name: 'asc' } });
    return rows.map((r) => ({ ...r, channel: 'email' }));
  }

  async findTemplateById(id: string): Promise<TemplateEntity | null> {
    const r = await this.prisma.template.findUnique({ where: { id } });
    return r ? { ...r, channel: 'email' } : null;
  }

  async findTemplateByName(name: string): Promise<TemplateEntity | null> {
    const r = await this.prisma.template.findUnique({ where: { name } });
    return r ? { ...r, channel: 'email' } : null;
  }

  async saveTemplate(template: TemplateEntity): Promise<TemplateEntity> {
    const r = await this.prisma.template.upsert({
      where: { id: template.id },
      create: template,
      update: { name: template.name, subject: template.subject, bodyHtml: template.bodyHtml },
    });
    return { ...r, channel: 'email' };
  }

  async listAutomationRules(): Promise<AutomationRuleEntity[]> {
    const rows = await this.prisma.automationRule.findMany({ orderBy: { createdAt: 'asc' } });
    return rows.map((r) => ({
      ...r,
      conditionJson: (r.conditionJson as SegmentRuleAst | null) ?? null,
    }));
  }

  async findAutomationRuleById(id: string): Promise<AutomationRuleEntity | null> {
    const r = await this.prisma.automationRule.findUnique({ where: { id } });
    return r ? { ...r, conditionJson: (r.conditionJson as SegmentRuleAst | null) ?? null } : null;
  }

  async saveAutomationRule(rule: AutomationRuleEntity): Promise<AutomationRuleEntity> {
    const r = await this.prisma.automationRule.upsert({
      where: { id: rule.id },
      create: {
        id: rule.id,
        name: rule.name,
        triggerEvent: rule.triggerEvent,
        conditionJson: (rule.conditionJson ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        delayMinutes: rule.delayMinutes,
        templateId: rule.templateId,
        isActive: rule.isActive,
      },
      update: {
        name: rule.name,
        triggerEvent: rule.triggerEvent,
        conditionJson: (rule.conditionJson ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        delayMinutes: rule.delayMinutes,
        templateId: rule.templateId,
        isActive: rule.isActive,
      },
    });
    return { ...r, conditionJson: (r.conditionJson as SegmentRuleAst | null) ?? null };
  }

  async createAutomationRunIfNew(
    run: AutomationRunEntity,
  ): Promise<{ created: boolean; run: AutomationRunEntity }> {
    const existing = await this.prisma.automationRun.findUnique({
      where: { idempotencyKey: run.idempotencyKey },
    });
    if (existing) {
      return {
        created: false,
        run: { ...existing, status: existing.status as AutomationRunEntity['status'] },
      };
    }
    const created = await this.prisma.automationRun.create({ data: run });
    return {
      created: true,
      run: { ...created, status: created.status as AutomationRunEntity['status'] },
    };
  }

  async findAutomationRunById(id: string): Promise<AutomationRunEntity | null> {
    const r = await this.prisma.automationRun.findUnique({ where: { id } });
    return r ? { ...r, status: r.status as AutomationRunEntity['status'] } : null;
  }

  async updateAutomationRunStatus(
    id: string,
    status: AutomationRunEntity['status'],
  ): Promise<void> {
    await this.prisma.automationRun.update({
      where: { id },
      data: { status, executedAt: new Date() },
    });
  }

  async cancelPendingRunsForCustomer(customerId: string): Promise<void> {
    await this.prisma.automationRun.updateMany({
      where: { customerId, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
  }

  async saveCommunicationLog(log: CommunicationLogEntity): Promise<CommunicationLogEntity> {
    const r = await this.prisma.communicationLog.upsert({
      where: { id: log.id },
      create: log,
      update: {
        subject: log.subject,
        bodyHtml: log.bodyHtml,
        status: log.status,
        providerMessageId: log.providerMessageId,
        approvedByUserId: log.approvedByUserId,
        sentAt: log.sentAt,
      },
    });
    return { ...r, status: r.status as CommunicationLogEntity['status'] };
  }

  async findCommunicationLogById(id: string): Promise<CommunicationLogEntity | null> {
    const r = await this.prisma.communicationLog.findUnique({ where: { id } });
    return r ? { ...r, status: r.status as CommunicationLogEntity['status'] } : null;
  }

  async listCommunicationsByCustomer(customerId: string): Promise<CommunicationLogEntity[]> {
    const rows = await this.prisma.communicationLog.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => ({ ...r, status: r.status as CommunicationLogEntity['status'] }));
  }

  async scrubCustomerCommunications(customerId: string): Promise<void> {
    await this.prisma.communicationLog.updateMany({
      where: { customerId },
      data: {
        subject: '[REDACTED VIA GDPR DELETE]',
        bodyHtml: '<p>[REDACTED VIA GDPR DELETE]</p>',
      },
    });
  }
}

export class PrismaSegmentRepository implements SegmentRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async list(): Promise<SegmentEntity[]> {
    const rows = await this.prisma.segment.findMany({ orderBy: { createdAt: 'desc' } });
    return rows.map((r) => ({ ...r, rulesJson: r.rulesJson as SegmentRuleAst }));
  }

  async findById(id: string): Promise<SegmentEntity | null> {
    const r = await this.prisma.segment.findUnique({ where: { id } });
    return r ? { ...r, rulesJson: r.rulesJson as SegmentRuleAst } : null;
  }

  async save(segment: SegmentEntity): Promise<SegmentEntity> {
    const r = await this.prisma.segment.upsert({
      where: { id: segment.id },
      create: {
        id: segment.id,
        name: segment.name,
        description: segment.description,
        rulesJson: segment.rulesJson as unknown as Prisma.InputJsonValue,
        generatedByAi: segment.generatedByAi,
      },
      update: {
        name: segment.name,
        description: segment.description,
        rulesJson: segment.rulesJson as unknown as Prisma.InputJsonValue,
      },
    });
    return { ...r, rulesJson: r.rulesJson as SegmentRuleAst };
  }

  async delete(id: string): Promise<void> {
    await this.prisma.segment.delete({ where: { id } });
  }
}

export class PrismaAuditLogRepository implements AuditLogRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async save(entry: AgentAuditLogEntity): Promise<AgentAuditLogEntity> {
    const r = await this.prisma.agentAuditLog.create({
      data: {
        id: entry.id || crypto.randomUUID(),
        userId: entry.userId,
        agentType: entry.agentType,
        customerId: entry.customerId,
        inputJson: entry.inputJson as Prisma.InputJsonValue,
        toolCallsJson: entry.toolCallsJson as unknown as Prisma.InputJsonValue,
        outputJson: entry.outputJson as Prisma.InputJsonValue,
        status: entry.status,
        latencyMs: entry.latencyMs,
      },
    });
    return mapAudit(r);
  }

  async list(limit = 50): Promise<AgentAuditLogEntity[]> {
    const rows = await this.prisma.agentAuditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map(mapAudit);
  }

  async scrubCustomerAuditLogs(customerId: string): Promise<void> {
    await this.prisma.agentAuditLog.updateMany({
      where: { customerId },
      data: {
        inputJson: { redacted: true },
        toolCallsJson: [],
        outputJson: { redacted: true },
      },
    });
  }
}

function mapUser(r: {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  role: string;
  createdAt: Date;
}): UserEntity {
  return { ...r, role: r.role as UserRole };
}

function mapCustomer(r: Prisma.CustomerGetPayload<Record<string, never>>): CustomerEntity {
  return {
    ...r,
    billingAddress: (r.billingAddress as Record<string, unknown> | null) ?? null,
    shippingAddress: (r.shippingAddress as Record<string, unknown> | null) ?? null,
    rfmSegment: r.rfmSegment as RfmSegment,
  };
}

function mapOrder(
  r: Prisma.OrderGetPayload<{
    include: { items: true; refunds: true; shipments: true; statusHistory: true };
  }>,
): OrderEntity {
  return {
    ...r,
    status: r.status as OrderStatus,
    wooSyncStatus: r.wooSyncStatus as OrderEntity['wooSyncStatus'],
    statusHistory: r.statusHistory.map((h) => ({
      ...h,
      fromStatus: h.fromStatus as OrderStatus,
      toStatus: h.toStatus as OrderStatus,
    })),
  };
}

function mapWebhookInbox(
  r: Prisma.WebhookInboxGetPayload<Record<string, never>>,
): WebhookInboxEntity {
  return {
    ...r,
    status: r.status as WebhookInboxEntity['status'],
    payload: r.payload as Record<string, unknown>,
  };
}

function mapDlq(r: Prisma.DeadLetterEventGetPayload<Record<string, never>>): DeadLetterEventEntity {
  return {
    ...r,
    payload: r.payload as Record<string, unknown>,
    status: r.status as DeadLetterEventEntity['status'],
  };
}

function mapAudit(r: Prisma.AgentAuditLogGetPayload<Record<string, never>>): AgentAuditLogEntity {
  return {
    ...r,
    agentType: r.agentType as AgentAuditLogEntity['agentType'],
    inputJson: r.inputJson as Record<string, unknown>,
    toolCallsJson: r.toolCallsJson as AgentAuditLogEntity['toolCallsJson'],
    outputJson: r.outputJson as Record<string, unknown>,
    status: r.status as AgentAuditLogEntity['status'],
  };
}
