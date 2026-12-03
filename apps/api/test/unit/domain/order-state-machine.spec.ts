import { describe, expect, it } from 'vitest';
import {
  InvalidOrderTransitionError,
  OrderLifecycleStateMachine,
} from '../../../src/domain/services/order-state-machine';
import {
  computeOrderCanonicalHash,
  decimalStringToCents,
  normalizeEmail,
} from '../../../src/domain/value-objects/primitives';

describe('OrderLifecycleStateMachine & Domain Primitives', () => {
  const sm = new OrderLifecycleStateMachine();

  it('permits valid order transitions and rejects invalid ones', () => {
    expect(sm.transition('pending', 'processing')).toBe('processing');
    expect(sm.transition('processing', 'completed')).toBe('completed');
    expect(sm.transition('completed', 'refunded')).toBe('refunded');
    expect(sm.transition('completed', 'completed')).toBe('completed');

    expect(() => sm.transition('refunded', 'processing')).toThrow(InvalidOrderTransitionError);
    expect(() => sm.transition('deleted', 'completed')).toThrow(InvalidOrderTransitionError);
  });

  it('reconciles external WooCommerce transitions safely', () => {
    expect(sm.reconcileExternalTransition('pending', 'completed')).toEqual({
      status: 'completed',
      changed: true,
    });
    expect(sm.reconcileExternalTransition('completed', 'completed')).toEqual({
      status: 'completed',
      changed: false,
    });
  });

  it('normalizes emails, converts decimals to cents, and computes stable canonical hashes', () => {
    expect(normalizeEmail('  Alice.Chen@Example.COM ')).toBe('alice.chen@example.com');
    expect(normalizeEmail('')).toBeNull();
    expect(normalizeEmail('not-an-email')).toBeNull();
    expect(decimalStringToCents('149.50')).toBe(14950);
    expect(decimalStringToCents(null)).toBe(0);

    const h1 = computeOrderCanonicalHash({
      status: 'completed',
      currency: 'usd',
      totalCents: 1000,
      refundedCents: 0,
      billingEmail: 'A@B.COM',
      items: [
        { wooProductId: 2, sku: 'B', name: 'B', quantity: 1, totalCents: 500 },
        { wooProductId: 1, sku: 'A', name: 'A', quantity: 1, totalCents: 500 },
      ],
    });
    const h2 = computeOrderCanonicalHash({
      status: 'completed',
      currency: 'USD',
      totalCents: 1000,
      refundedCents: 0,
      billingEmail: 'a@b.com',
      items: [
        { wooProductId: 1, sku: 'A', name: 'A', quantity: 1, totalCents: 500 },
        { wooProductId: 2, sku: 'B', name: 'B', quantity: 1, totalCents: 500 },
      ],
    });
    expect(h1).toBe(h2);
  });
});
