import crypto from 'node:crypto';
import { OrderStatus } from '@crm/shared';
import {
  CustomerEntity,
  DeadLetterEventEntity,
  OrderEntity,
  OrderItemEntity,
  RefundEntity,
  WebhookInboxEntity,
} from '../../../domain/entities/types';
import {
  computeOrderCanonicalHash,
  decimalStringToCents,
  normalizeEmail,
} from '../../../domain/value-objects/primitives';
import { OrderLifecycleStateMachine } from '../../../domain/services/order-state-machine';
import { DefaultRfmScoringStrategy } from '../../../domain/services/rfm-scoring.strategy';
import { EventBusPort, JobQueuePort } from '../../ports/messaging.port';
import { CustomerRepository, OrderRepository, SyncRepository } from '../../ports/repositories.port';
import { WooCommercePort, WooCustomerPayload, WooOrderPayload } from '../../ports/woocommerce.port';

export interface ReceiveWebhookInput {
  rawBody: Buffer;
  signatureHeader?: string;
  deliveryIdHeader?: string;
  topicHeader?: string;
  parsedBody: Record<string, unknown>;
}

export class WooSyncUseCase {
  private readonly stateMachine = new OrderLifecycleStateMachine();
  private readonly rfmStrategy = new DefaultRfmScoringStrategy();

  constructor(
    private readonly storeId: string,
    private readonly webhookSecret: string,
    private readonly wooPort: WooCommercePort,
    private readonly customerRepo: CustomerRepository,
    private readonly orderRepo: OrderRepository,
    private readonly syncRepo: SyncRepository,
    private readonly jobQueue: JobQueuePort,
    private readonly eventBus: EventBusPort,
  ) {}

  verifyWebhookSignature(rawBody: Buffer, signatureHeader?: string): boolean {
    if (!signatureHeader || !this.webhookSecret) return false;
    const expectedBase64 = crypto
      .createHmac('sha256', this.webhookSecret)
      .update(rawBody)
      .digest('base64');

    const providedBuf = Buffer.from(signatureHeader.trim(), 'base64');
    const expectedBuf = Buffer.from(expectedBase64, 'base64');

    if (providedBuf.length === 0 || providedBuf.length !== expectedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(providedBuf, expectedBuf);
  }

  async receiveWebhook(input: ReceiveWebhookInput): Promise<{
    accepted: boolean;
    duplicate?: boolean;
    ping?: boolean;
    inboxId?: string;
  }> {
    if (!this.verifyWebhookSignature(input.rawBody, input.signatureHeader)) {
      throw new UnauthorizedWebhookError('Invalid X-WC-Webhook-Signature');
    }

    // Handle WooCommerce webhook-creation test ping (e.g. { webhook_id: 12 })
    if (
      typeof input.parsedBody.webhook_id !== 'undefined' &&
      typeof input.parsedBody.id === 'undefined'
    ) {
      return { accepted: true, ping: true };
    }

    const topic = input.topicHeader || 'unknown';
    const resourceId = String(input.parsedBody.id ?? 'unknown');
    const deliveryId =
      input.deliveryIdHeader?.trim() ||
      crypto
        .createHash('sha256')
        .update(
          `${topic}:${resourceId}:${String(input.parsedBody.date_modified_gmt ?? '')}:${input.rawBody.toString('utf8')}`,
        )
        .digest('hex');

    const inboxEntry: WebhookInboxEntity = {
      id: crypto.randomUUID(),
      deliveryId,
      topic,
      resourceId,
      status: 'PENDING',
      attempts: 0,
      payload: input.parsedBody,
      errorMessage: null,
      createdAt: new Date(),
      processedAt: null,
    };

    const { inserted, record } = await this.syncRepo.insertWebhookInboxIfNew(inboxEntry);
    if (!inserted) {
      if (record.status === 'ENQUEUE_FAILED') {
        await this.enqueueWithRecovery(record.id, record.deliveryId);
        return { accepted: true, duplicate: false, inboxId: record.id };
      }
      return { accepted: true, duplicate: true, inboxId: record.id };
    }

    await this.enqueueWithRecovery(record.id, record.deliveryId);
    return { accepted: true, duplicate: false, inboxId: record.id };
  }

  private async enqueueWithRecovery(inboxId: string, deliveryId: string): Promise<void> {
    try {
      await this.jobQueue.enqueueWebhookProcessing(inboxId, deliveryId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Queue enqueue error';
      await this.syncRepo.updateWebhookInboxStatus(inboxId, 'ENQUEUE_FAILED', msg);
      throw err;
    }
  }

  async processWebhookInboxItem(inboxId: string, recordDlqOnFailure = true): Promise<void> {
    const inbox = await this.syncRepo.findWebhookInboxById(inboxId);
    if (!inbox || inbox.status === 'PROCESSED') return;

    try {
      const topic = inbox.topic.toLowerCase();
      if (topic.startsWith('customer.')) {
        await this.ingestWooCustomer(inbox.payload as unknown as WooCustomerPayload);
      } else if (topic === 'order.deleted') {
        const wooOrderId = Number(inbox.payload.id ?? inbox.resourceId);
        await this.softDeleteWooOrder(wooOrderId);
      } else if (topic.startsWith('order.')) {
        await this.ingestWooOrder(inbox.payload as unknown as WooOrderPayload);
      }
      await this.syncRepo.updateWebhookInboxStatus(inbox.id, 'PROCESSED', null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const stack = err instanceof Error ? (err.stack ?? '') : '';
      await this.syncRepo.updateWebhookInboxStatus(inbox.id, 'FAILED', msg);
      if (recordDlqOnFailure) {
        const dlq: DeadLetterEventEntity = {
          id: crypto.randomUUID(),
          source: 'webhook',
          topicOrJob: inbox.topic,
          idempotencyKey: inbox.deliveryId,
          payload: inbox.payload,
          errorMessage: msg,
          stackTrace: stack,
          status: 'OPEN',
          replayCount: 0,
          createdAt: new Date(),
          replayedAt: null,
        };
        await this.syncRepo.recordDeadLetter(dlq);
      }
      throw err;
    }
  }

  async ingestWooCustomer(payload: WooCustomerPayload): Promise<CustomerEntity> {
    const incomingUpdated = parseWooGmtDate(payload.date_modified_gmt);

    let existing = await this.customerRepo.findByWooId(this.storeId, payload.id);
    if (existing?.mergedIntoId) {
      existing = (await this.resolveSurvivingCustomer(existing.mergedIntoId)) ?? existing;
    }

    const email = normalizeEmail(payload.email ?? payload.billing?.email);
    if (!existing && email) {
      const byEmail = await this.customerRepo.findByEmail(this.storeId, email);
      if (byEmail) {
        existing = byEmail.mergedIntoId
          ? ((await this.resolveSurvivingCustomer(byEmail.mergedIntoId)) ?? byEmail)
          : byEmail;
      }
    }

    if (existing?.anonymizedAt) {
      return existing;
    }

    if (existing?.wooUpdatedAt && incomingUpdated < existing.wooUpdatedAt) {
      return existing;
    }

    const now = new Date();
    const isNew = !existing;
    const customer: CustomerEntity = {
      id: existing?.id ?? crypto.randomUUID(),
      storeId: this.storeId,
      wooCustomerId: existing?.mergedIntoId ? existing.wooCustomerId : payload.id,
      email: email ?? existing?.email ?? null,
      firstName: payload.first_name || payload.billing?.first_name || existing?.firstName || '',
      lastName: payload.last_name || payload.billing?.last_name || existing?.lastName || '',
      phone: payload.billing?.phone || existing?.phone || '',
      billingAddress:
        (payload.billing as Record<string, unknown>) ?? existing?.billingAddress ?? null,
      shippingAddress:
        (payload.shipping as Record<string, unknown>) ?? existing?.shippingAddress ?? null,
      ltvCents: existing?.ltvCents ?? 0,
      ordersCount: existing?.ordersCount ?? 0,
      rfmRecency: existing?.rfmRecency ?? 1,
      rfmFrequency: existing?.rfmFrequency ?? 1,
      rfmMonetary: existing?.rfmMonetary ?? 1,
      rfmSegment: existing?.rfmSegment ?? 'prospect',
      marketingConsent: existing?.marketingConsent ?? true,
      unsubscribedAt: existing?.unsubscribedAt ?? null,
      anonymizedAt: null,
      mergedIntoId: null,
      wooUpdatedAt: incomingUpdated,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    const saved = await this.customerRepo.save(customer);

    if (isNew) {
      await this.dispatchDomainEvent({
        eventType: 'customer.created',
        aggregateType: 'customer',
        aggregateId: saved.id,
        idempotencyKey: `customer.created:${saved.id}`,
        occurredAt: now.toISOString(),
        payload: { customerId: saved.id, wooCustomerId: payload.id },
      });
    }

    return saved;
  }

  async ingestWooOrder(payload: WooOrderPayload): Promise<OrderEntity> {
    const existing = await this.orderRepo.findByWooId(this.storeId, payload.id);

    const wooCreatedAt = parseWooGmtDate(payload.date_created_gmt);
    const wooUpdatedAt = parseWooGmtDate(payload.date_modified_gmt);

    if (existing && wooUpdatedAt < existing.wooUpdatedAt) {
      return existing;
    }

    const items: OrderItemEntity[] = (payload.line_items ?? []).map((li) => ({
      id: crypto.randomUUID(),
      orderId: existing?.id ?? '',
      wooProductId: li.product_id,
      sku: li.sku ?? '',
      name: li.name,
      quantity: li.quantity,
      totalCents: decimalStringToCents(li.total),
    }));

    const refunds: RefundEntity[] = (payload.refunds ?? []).map((rf) => ({
      id: crypto.randomUUID(),
      orderId: existing?.id ?? '',
      wooRefundId: rf.id,
      amountCents: Math.abs(decimalStringToCents(rf.total)),
      reason: rf.reason ?? '',
      createdAt: rf.date_created_gmt ? parseWooGmtDate(rf.date_created_gmt) : new Date(),
    }));

    const totalCents = decimalStringToCents(payload.total);
    const refundedCents =
      payload.total_refunded !== undefined
        ? decimalStringToCents(payload.total_refunded)
        : refunds.reduce((s, r) => s + r.amountCents, 0);

    const incomingStatus = existing?.deletedAt
      ? 'deleted'
      : normalizeWooOrderStatus(payload.status);
    const canonicalHash = computeOrderCanonicalHash({
      status: incomingStatus,
      currency: payload.currency || 'USD',
      totalCents,
      refundedCents,
      deletedAt: existing?.deletedAt?.toISOString() ?? null,
      items,
    });

    // Echo-loop & duplicate no-op guard BEFORE resolving/creating guest customer stubs
    if (existing && existing.canonicalHash === canonicalHash) {
      return existing;
    }

    const customer = existing
      ? ((await this.customerRepo.findById(existing.customerId)) ??
        (await this.resolveOrCreateOrderCustomer(payload)))
      : await this.resolveOrCreateOrderCustomer(payload);

    const orderId = existing?.id ?? crypto.randomUUID();
    const now = new Date();
    items.forEach((i) => (i.orderId = orderId));
    refunds.forEach((r) => (r.orderId = orderId));

    const statusReconcile = existing
      ? this.stateMachine.reconcileExternalTransition(existing.status, incomingStatus)
      : { status: incomingStatus, changed: true };

    const history = [...(existing?.statusHistory ?? [])];
    if (!existing || statusReconcile.changed) {
      history.push({
        id: crypto.randomUUID(),
        orderId,
        fromStatus: existing?.status ?? incomingStatus,
        toStatus: incomingStatus,
        source: 'woocommerce_sync',
        changedAt: now,
      });
    }

    const order: OrderEntity = {
      id: orderId,
      storeId: this.storeId,
      wooOrderId: payload.id,
      orderNumber: payload.number ?? String(payload.id),
      customerId: customer.id,
      status: incomingStatus,
      wooSyncStatus: 'SYNCED',
      currency: (payload.currency || 'USD').toUpperCase(),
      totalCents,
      refundedCents,
      wooCreatedAt,
      wooUpdatedAt,
      deletedAt: existing?.deletedAt ?? null,
      canonicalHash,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      items,
      refunds,
      shipments: existing?.shipments ?? [],
      statusHistory: history,
    };

    const saved = await this.orderRepo.saveOrderGraph(order);
    const rfmAfter = await this.recalculateCustomerMetrics(customer.id);

    if (!existing) {
      await this.dispatchDomainEvent({
        eventType: 'order.created',
        aggregateType: 'order',
        aggregateId: saved.id,
        idempotencyKey: `order.created:${saved.id}`,
        occurredAt: now.toISOString(),
        payload: {
          orderId: saved.id,
          wooOrderId: saved.wooOrderId,
          customerId: customer.id,
          status: saved.status,
          totalCents: saved.totalCents,
        },
      });
    } else if (statusReconcile.changed) {
      await this.dispatchDomainEvent({
        eventType: 'order.status_changed',
        aggregateType: 'order',
        aggregateId: saved.id,
        idempotencyKey: `order.status_changed:${saved.id}:${saved.status}:${canonicalHash.slice(0, 12)}`,
        occurredAt: now.toISOString(),
        payload: {
          orderId: saved.id,
          wooOrderId: saved.wooOrderId,
          customerId: customer.id,
          fromStatus: existing.status,
          toStatus: saved.status,
          source: 'woocommerce_sync',
        },
      });
    }

    if (
      (saved.status === 'completed' || saved.status === 'processing') &&
      (!existing || (existing.status !== 'completed' && existing.status !== 'processing'))
    ) {
      await this.dispatchDomainEvent({
        eventType: 'order.completed',
        aggregateType: 'order',
        aggregateId: saved.id,
        idempotencyKey: `order.completed:${saved.id}`,
        occurredAt: now.toISOString(),
        payload: {
          orderId: saved.id,
          wooOrderId: saved.wooOrderId,
          customerId: customer.id,
          isFirstQualifyingOrder: rfmAfter.ordersCount === 1,
          totalCents: saved.totalCents,
          currency: saved.currency,
        },
      });
    }

    return saved;
  }

  async softDeleteWooOrder(wooOrderId: number): Promise<void> {
    const existing = await this.orderRepo.findByWooId(this.storeId, wooOrderId);
    if (!existing || existing.deletedAt) return;

    const now = new Date();
    const deletedHash = computeOrderCanonicalHash({
      status: 'deleted',
      currency: existing.currency,
      totalCents: existing.totalCents,
      refundedCents: existing.refundedCents,
      deletedAt: now.toISOString(),
      items: existing.items ?? [],
    });

    const updated: OrderEntity = {
      ...existing,
      status: 'deleted',
      deletedAt: now,
      canonicalHash: deletedHash,
      updatedAt: now,
      statusHistory: [
        ...(existing.statusHistory ?? []),
        {
          id: crypto.randomUUID(),
          orderId: existing.id,
          fromStatus: existing.status,
          toStatus: 'deleted',
          source: 'woocommerce_webhook_delete',
          changedAt: now,
        },
      ],
    };
    await this.orderRepo.saveOrderGraph(updated);
    await this.recalculateCustomerMetrics(existing.customerId);
    await this.dispatchDomainEvent({
      eventType: 'order.deleted',
      aggregateType: 'order',
      aggregateId: existing.id,
      idempotencyKey: `order.deleted:${existing.id}`,
      occurredAt: now.toISOString(),
      payload: { orderId: existing.id, wooOrderId, customerId: existing.customerId },
    });
  }

  async recalculateCustomerMetrics(customerId: string) {
    const customer = await this.customerRepo.findById(customerId);
    const orders = await this.orderRepo.listByCustomerId(customerId);
    const rfm = this.rfmStrategy.calculate(
      orders.map((o) => ({
        status: o.status,
        totalCents: o.totalCents,
        refundedCents: o.refundedCents,
        wooCreatedAt: o.wooCreatedAt,
        deletedAt: o.deletedAt,
      })),
    );

    if (customer) {
      await this.customerRepo.save({
        ...customer,
        ordersCount: rfm.ordersCount,
        ltvCents: rfm.ltvCents,
        rfmRecency: rfm.rfmRecency,
        rfmFrequency: rfm.rfmFrequency,
        rfmMonetary: rfm.rfmMonetary,
        rfmSegment: rfm.rfmSegment,
        updatedAt: new Date(),
      });
    }
    return rfm;
  }

  async runBackfill(): Promise<{ customersSynced: number; ordersSynced: number }> {
    let customersSynced = 0;
    let page = 1;
    let totalPages = 1;

    await this.syncRepo.upsertCursor({
      id: `${this.storeId}:customers`,
      storeId: this.storeId,
      resource: 'customers',
      lastPage: 0,
      lastSyncedAt: null,
      lastReconcileAt: null,
      status: 'RUNNING',
    });

    do {
      const res = await this.wooPort.fetchCustomersPage({ page, perPage: 100 });
      totalPages = Math.max(1, res.totalPages);
      for (const c of res.items) {
        await this.ingestWooCustomer(c);
        customersSynced++;
      }
      await this.syncRepo.upsertCursor({
        id: `${this.storeId}:customers`,
        storeId: this.storeId,
        resource: 'customers',
        lastPage: page,
        lastSyncedAt: new Date(),
        lastReconcileAt: null,
        status: page >= totalPages ? 'IDLE' : 'RUNNING',
      });
      page++;
    } while (page <= totalPages);

    let ordersSynced = 0;
    page = 1;
    totalPages = 1;
    do {
      const res = await this.wooPort.fetchOrdersPage({ page, perPage: 100 });
      totalPages = Math.max(1, res.totalPages);
      for (const o of res.items) {
        await this.ingestWooOrder(o);
        ordersSynced++;
      }
      await this.syncRepo.upsertCursor({
        id: `${this.storeId}:orders`,
        storeId: this.storeId,
        resource: 'orders',
        lastPage: page,
        lastSyncedAt: new Date(),
        lastReconcileAt: new Date(),
        status: page >= totalPages ? 'IDLE' : 'RUNNING',
      });
      page++;
    } while (page <= totalPages);

    return { customersSynced, ordersSynced };
  }

  async runReconciliation(): Promise<{ customersUpdated: number; ordersUpdated: number }> {
    const orderCursor = await this.syncRepo.getCursor(this.storeId, 'orders');
    const lookback = orderCursor?.lastReconcileAt
      ? new Date(orderCursor.lastReconcileAt.getTime() - 15 * 60 * 1000)
      : new Date(Date.now() - 24 * 60 * 60 * 1000);

    let customersUpdated = 0;
    let page = 1;
    let totalPages = 1;
    do {
      const res = await this.wooPort.fetchCustomersPage({
        page,
        perPage: 100,
        modifiedAfter: lookback,
      });
      totalPages = Math.max(1, res.totalPages);
      for (const c of res.items) {
        await this.ingestWooCustomer(c);
        customersUpdated++;
      }
      page++;
    } while (page <= totalPages);

    let ordersUpdated = 0;
    page = 1;
    totalPages = 1;
    do {
      const res = await this.wooPort.fetchOrdersPage({
        page,
        perPage: 100,
        modifiedAfter: lookback,
      });
      totalPages = Math.max(1, res.totalPages);
      for (const o of res.items) {
        await this.ingestWooOrder(o);
        ordersUpdated++;
      }
      page++;
    } while (page <= totalPages);

    await this.syncRepo.upsertCursor({
      id: `${this.storeId}:orders`,
      storeId: this.storeId,
      resource: 'orders',
      lastPage: 1,
      lastSyncedAt: new Date(),
      lastReconcileAt: new Date(),
      status: 'IDLE',
    });

    return { customersUpdated, ordersUpdated };
  }

  async sweepStaleWebhooks(maxAgeMs = 60_000): Promise<number> {
    const cutoff = new Date(Date.now() - maxAgeMs);
    const stale = await this.syncRepo.listStalePendingWebhooks(cutoff);
    for (const item of stale) {
      await this.jobQueue.enqueueWebhookProcessing(item.id, item.deliveryId);
    }
    return stale.length;
  }

  async replayDeadLetter(dlqId: string): Promise<DeadLetterEventEntity> {
    const dlq = await this.syncRepo.findDeadLetterById(dlqId);
    if (!dlq) {
      throw new Error(`DeadLetterEvent ${dlqId} not found`);
    }
    await this.jobQueue.enqueueDeadLetterReplay(dlq.id, dlq.topicOrJob, dlq.payload);
    return this.syncRepo.markDeadLetterReplayed(dlq.id);
  }

  private async resolveOrCreateOrderCustomer(payload: WooOrderPayload): Promise<CustomerEntity> {
    const email = normalizeEmail(payload.billing?.email);
    if (payload.customer_id && payload.customer_id > 0) {
      let existing = await this.customerRepo.findByWooId(this.storeId, payload.customer_id);
      if (existing?.mergedIntoId) {
        existing = (await this.resolveSurvivingCustomer(existing.mergedIntoId)) ?? existing;
      }
      if (existing) return existing;

      if (email) {
        const byEmail = await this.customerRepo.findByEmail(this.storeId, email);
        if (byEmail) {
          if (byEmail.anonymizedAt) return byEmail;
          return this.customerRepo.save({
            ...byEmail,
            wooCustomerId: byEmail.wooCustomerId ?? payload.customer_id,
            updatedAt: new Date(),
          });
        }
      }

      return this.customerRepo.upsertByWooIdOrEmail({
        storeId: this.storeId,
        wooCustomerId: payload.customer_id,
        email,
        firstName: payload.billing?.first_name ?? '',
        lastName: payload.billing?.last_name ?? '',
        phone: payload.billing?.phone ?? '',
        billingAddress: (payload.billing as Record<string, unknown>) ?? null,
        shippingAddress: (payload.shipping as Record<string, unknown>) ?? null,
      });
    }

    // Guest checkout (customer_id === 0)
    if (email) {
      const byEmail = await this.customerRepo.findByEmail(this.storeId, email);
      if (byEmail) {
        return byEmail.mergedIntoId
          ? ((await this.resolveSurvivingCustomer(byEmail.mergedIntoId)) ?? byEmail)
          : byEmail;
      }
      return this.customerRepo.upsertByWooIdOrEmail({
        storeId: this.storeId,
        wooCustomerId: null,
        email,
        firstName: payload.billing?.first_name ?? '',
        lastName: payload.billing?.last_name ?? '',
        phone: payload.billing?.phone ?? '',
        billingAddress: (payload.billing as Record<string, unknown>) ?? null,
        shippingAddress: (payload.shipping as Record<string, unknown>) ?? null,
      });
    }

    // Quarantined guest stub for orders without email
    const now = new Date();
    return this.customerRepo.save({
      id: crypto.randomUUID(),
      storeId: this.storeId,
      wooCustomerId: null,
      email: null,
      firstName: payload.billing?.first_name || 'Guest',
      lastName: payload.billing?.last_name || `#${payload.id}`,
      phone: payload.billing?.phone || '',
      billingAddress: (payload.billing as Record<string, unknown>) ?? null,
      shippingAddress: (payload.shipping as Record<string, unknown>) ?? null,
      ltvCents: 0,
      ordersCount: 0,
      rfmRecency: 1,
      rfmFrequency: 1,
      rfmMonetary: 1,
      rfmSegment: 'prospect',
      marketingConsent: false,
      unsubscribedAt: null,
      anonymizedAt: null,
      mergedIntoId: null,
      wooUpdatedAt: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  private async resolveSurvivingCustomer(targetId: string): Promise<CustomerEntity | null> {
    let current = await this.customerRepo.findById(targetId);
    const seen = new Set<string>();
    while (current?.mergedIntoId && !seen.has(current.id)) {
      seen.add(current.id);
      current = await this.customerRepo.findById(current.mergedIntoId);
    }
    return current;
  }

  private async dispatchDomainEvent(event: Parameters<EventBusPort['publish']>[0]): Promise<void> {
    const outboxId = crypto.randomUUID();
    await this.syncRepo.enqueueOutboxEvent({
      id: outboxId,
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      eventType: event.eventType,
      payload: event.payload,
      idempotencyKey: event.idempotencyKey,
      status: 'PENDING',
      attempts: 0,
      createdAt: new Date(),
      publishedAt: null,
    });
    try {
      await this.eventBus.publish(event);
      try {
        await this.syncRepo.markOutboxPublished(outboxId);
      } catch {
        // Prior idempotent outbox record kept its original id
      }
    } catch {
      try {
        await this.syncRepo.markOutboxFailed(outboxId);
      } catch {
        // Ignore missing row when idempotent insert skipped duplicate
      }
    }
  }

  async flushPendingOutbox(limit = 50): Promise<number> {
    const pending = await this.syncRepo.listPendingOutboxEvents(limit);
    let published = 0;
    for (const ev of pending) {
      try {
        await this.eventBus.publish({
          eventType: ev.eventType as Parameters<EventBusPort['publish']>[0]['eventType'],
          aggregateType: ev.aggregateType as 'customer' | 'order',
          aggregateId: ev.aggregateId,
          idempotencyKey: ev.idempotencyKey,
          occurredAt: ev.createdAt.toISOString(),
          payload: ev.payload,
        });
        await this.syncRepo.markOutboxPublished(ev.id);
        published++;
      } catch {
        await this.syncRepo.markOutboxFailed(ev.id);
      }
    }
    return published;
  }
}

export class UnauthorizedWebhookError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnauthorizedWebhookError';
  }
}

function parseWooGmtDate(raw?: string): Date {
  if (!raw) return new Date();
  const normalized = /(Z|[+-]\d{2}:\d{2})$/i.test(raw) ? raw : `${raw}Z`;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function normalizeWooOrderStatus(raw?: string): OrderStatus {
  const allowed: readonly OrderStatus[] = [
    'pending',
    'processing',
    'on-hold',
    'completed',
    'cancelled',
    'refunded',
    'failed',
    'deleted',
  ];
  const normalized = (raw ?? 'pending').toLowerCase() as OrderStatus;
  return allowed.includes(normalized) ? normalized : 'pending';
}
