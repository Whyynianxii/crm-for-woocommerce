import { OrderStatus } from '@crm/shared';

export type DomainEventType =
  | 'customer.created'
  | 'customer.inactive_60d'
  | 'order.created'
  | 'order.status_changed'
  | 'order.completed'
  | 'order.shipped'
  | 'order.refunded'
  | 'order.deleted'
  | 'customer.gdpr_deleted';

export interface DomainEvent<T = Record<string, unknown>> {
  eventType: DomainEventType;
  aggregateType: 'customer' | 'order';
  aggregateId: string;
  idempotencyKey: string;
  occurredAt: string;
  payload: T;
}

export interface OrderCompletedPayload {
  orderId: string;
  wooOrderId: number;
  customerId: string;
  isFirstQualifyingOrder: boolean;
  totalCents: number;
  currency: string;
}

export interface OrderShippedPayload {
  orderId: string;
  wooOrderId: number;
  customerId: string;
  carrier: string;
  trackingNumber: string;
  trackingUrl: string;
}

export interface OrderStatusChangedPayload {
  orderId: string;
  wooOrderId: number;
  customerId: string;
  fromStatus: OrderStatus;
  toStatus: OrderStatus;
  source: string;
}
