import { OrderStatus } from '@crm/shared';

const ALLOWED_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending: ['processing', 'on-hold', 'completed', 'cancelled', 'failed', 'deleted'],
  processing: ['on-hold', 'completed', 'cancelled', 'refunded', 'failed', 'deleted'],
  'on-hold': ['processing', 'completed', 'cancelled', 'refunded', 'failed', 'deleted'],
  completed: ['refunded', 'cancelled', 'deleted'],
  cancelled: ['pending', 'processing', 'deleted'],
  refunded: ['deleted'],
  failed: ['pending', 'processing', 'cancelled', 'deleted'],
  deleted: [],
};

export class InvalidOrderTransitionError extends Error {
  constructor(fromStatus: OrderStatus, toStatus: OrderStatus) {
    super(`Invalid order status transition from "${fromStatus}" to "${toStatus}"`);
    this.name = 'InvalidOrderTransitionError';
  }
}

export class OrderLifecycleStateMachine {
  canTransition(fromStatus: OrderStatus, toStatus: OrderStatus): boolean {
    if (fromStatus === toStatus) return true;
    return ALLOWED_TRANSITIONS[fromStatus]?.includes(toStatus) ?? false;
  }

  transition(fromStatus: OrderStatus, toStatus: OrderStatus): OrderStatus {
    if (!this.canTransition(fromStatus, toStatus)) {
      throw new InvalidOrderTransitionError(fromStatus, toStatus);
    }
    return toStatus;
  }

  /**
   * External WooCommerce webhooks reflect authoritative store state (e.g. admin force-changed status),
   * so inbound sync accepts any valid Woo status while recording the transition.
   */
  reconcileExternalTransition(
    fromStatus: OrderStatus,
    externalStatus: OrderStatus,
  ): {
    status: OrderStatus;
    changed: boolean;
  } {
    return {
      status: externalStatus,
      changed: fromStatus !== externalStatus,
    };
  }
}
