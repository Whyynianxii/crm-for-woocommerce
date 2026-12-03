import crypto from 'node:crypto';
import { OrderStatus } from '@crm/shared';
import { OrderEntity } from '../../../domain/entities/types';
import { OrderLifecycleStateMachine } from '../../../domain/services/order-state-machine';
import { DefaultRfmScoringStrategy } from '../../../domain/services/rfm-scoring.strategy';
import { computeOrderCanonicalHash } from '../../../domain/value-objects/primitives';
import { EventBusPort } from '../../ports/messaging.port';
import {
  CustomerRepository,
  OrderListFilter,
  OrderRepository,
  SyncRepository,
} from '../../ports/repositories.port';
import { WooCommercePort } from '../../ports/woocommerce.port';
import { NotFoundError } from '../customers/customer.use-case';

export class OrderUseCase {
  private readonly stateMachine = new OrderLifecycleStateMachine();
  private readonly rfmStrategy = new DefaultRfmScoringStrategy();

  constructor(
    private readonly wooPort: WooCommercePort,
    private readonly orderRepo: OrderRepository,
    private readonly customerRepo: CustomerRepository,
    private readonly syncRepo: SyncRepository,
    private readonly eventBus: EventBusPort,
  ) {}

  async list(filter: OrderListFilter) {
    return this.orderRepo.list(filter);
  }

  async getDetail(orderId: string): Promise<OrderEntity> {
    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new NotFoundError(`Order ${orderId} not found`);
    return order;
  }

  async updateStatus(
    orderId: string,
    toStatus: OrderStatus,
    pushToWoo: boolean,
  ): Promise<OrderEntity> {
    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new NotFoundError(`Order ${orderId} not found`);

    const nextStatus = this.stateMachine.transition(order.status, toStatus);
    const now = new Date();
    const canonicalHash = computeOrderCanonicalHash({
      status: nextStatus,
      currency: order.currency,
      totalCents: order.totalCents,
      refundedCents: order.refundedCents,
      deletedAt: order.deletedAt?.toISOString() ?? null,
      items: order.items ?? [],
    });

    const history = [
      ...(order.statusHistory ?? []),
      ...(order.status !== nextStatus
        ? [
            {
              id: crypto.randomUUID(),
              orderId: order.id,
              fromStatus: order.status,
              toStatus: nextStatus,
              source: 'crm_manual',
              changedAt: now,
            },
          ]
        : []),
    ];

    let wooSyncStatus: OrderEntity['wooSyncStatus'] = order.wooSyncStatus;
    if (pushToWoo) {
      wooSyncStatus = 'SYNCING';
      await this.orderRepo.saveOrderGraph({
        ...order,
        status: nextStatus,
        wooSyncStatus,
        canonicalHash,
        wooUpdatedAt: now,
        updatedAt: now,
        statusHistory: history,
      });

      try {
        await this.wooPort.updateOrderStatus(order.wooOrderId, nextStatus);
        wooSyncStatus = 'SYNCED';
      } catch {
        wooSyncStatus = 'FAILED';
      }
    }

    const saved = await this.orderRepo.saveOrderGraph({
      ...order,
      status: nextStatus,
      wooSyncStatus,
      canonicalHash,
      wooUpdatedAt: now,
      updatedAt: now,
      statusHistory: history,
    });

    await this.recalculateCustomerLtv(order.customerId);

    if (order.status !== nextStatus) {
      const event = {
        eventType: 'order.status_changed' as const,
        aggregateType: 'order' as const,
        aggregateId: saved.id,
        idempotencyKey: `order.status_changed:${saved.id}:${nextStatus}:${now.getTime()}`,
        occurredAt: now.toISOString(),
        payload: {
          orderId: saved.id,
          wooOrderId: saved.wooOrderId,
          customerId: saved.customerId,
          fromStatus: order.status,
          toStatus: nextStatus,
          source: 'crm_manual',
        },
      };
      await this.publishWithOutbox(event, now);
    }

    return saved;
  }

  async addShipment(
    orderId: string,
    input: {
      carrier: string;
      trackingNumber: string;
      trackingUrl?: string;
      notifyCustomer?: boolean;
    },
  ): Promise<OrderEntity> {
    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new NotFoundError(`Order ${orderId} not found`);

    const now = new Date();
    const shipment = {
      id: crypto.randomUUID(),
      orderId: order.id,
      carrier: input.carrier.trim(),
      trackingNumber: input.trackingNumber.trim(),
      trackingUrl: (input.trackingUrl ?? '').trim(),
      shippedAt: now,
    };

    await this.orderRepo.addShipment(shipment);

    const noteText = `Shipped via ${shipment.carrier}. Tracking #: ${shipment.trackingNumber}${
      shipment.trackingUrl ? ` (${shipment.trackingUrl})` : ''
    }`;
    try {
      await this.wooPort.createOrderNote(order.wooOrderId, noteText, input.notifyCustomer ?? true);
    } catch {
      // Keep CRM shipment recorded even if Woo note push transiently fails
    }

    const event = {
      eventType: 'order.shipped' as const,
      aggregateType: 'order' as const,
      aggregateId: order.id,
      idempotencyKey: `order.shipped:${order.id}:${shipment.trackingNumber}`,
      occurredAt: now.toISOString(),
      payload: {
        orderId: order.id,
        wooOrderId: order.wooOrderId,
        customerId: order.customerId,
        carrier: shipment.carrier,
        trackingNumber: shipment.trackingNumber,
        trackingUrl: shipment.trackingUrl,
      },
    };
    await this.publishWithOutbox(event, now);

    const updated = await this.orderRepo.findById(order.id);
    return updated ?? order;
  }

  private async publishWithOutbox(
    event: Parameters<EventBusPort['publish']>[0],
    now: Date,
  ): Promise<void> {
    const outboxId = crypto.randomUUID();
    await this.syncRepo.enqueueOutboxEvent({
      id: outboxId,
      ...event,
      status: 'PENDING',
      attempts: 0,
      createdAt: now,
      publishedAt: null,
    });
    try {
      await this.eventBus.publish(event);
      try {
        await this.syncRepo.markOutboxPublished(outboxId);
      } catch {
        // Ignore if idempotent upsert retained original row id
      }
    } catch (err) {
      try {
        await this.syncRepo.markOutboxFailed(outboxId);
      } catch {
        // Ignore missing outbox row on duplicate idempotency key
      }
      throw err;
    }
  }

  private async recalculateCustomerLtv(customerId: string): Promise<void> {
    const customer = await this.customerRepo.findById(customerId);
    if (!customer) return;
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
}
