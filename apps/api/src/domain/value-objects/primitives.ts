import crypto from 'node:crypto';

export function normalizeEmail(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if (!normalized || !normalized.includes('@')) return null;
  return normalized;
}

export function decimalStringToCents(amount: string | number | null | undefined): number {
  if (amount === null || amount === undefined || amount === '') return 0;
  const parsed = typeof amount === 'number' ? amount : Number.parseFloat(amount);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

export function centsToDecimalString(cents: number): string {
  return (cents / 100).toFixed(2);
}

export interface CanonicalOrderFingerprintInput {
  status: string;
  currency: string;
  totalCents: number;
  refundedCents: number;
  deletedAt?: string | null;
  items: Array<{
    wooProductId: number;
    sku: string;
    name: string;
    quantity: number;
    totalCents: number;
  }>;
  billingEmail?: string | null;
}

export function computeOrderCanonicalHash(input: CanonicalOrderFingerprintInput): string {
  const normalized = {
    status: input.status,
    currency: input.currency.toUpperCase(),
    totalCents: input.totalCents,
    refundedCents: input.refundedCents,
    deletedAt: input.deletedAt ?? null,
    billingEmail: normalizeEmail(input.billingEmail),
    items: [...input.items]
      .sort((a, b) => a.wooProductId - b.wooProductId || a.sku.localeCompare(b.sku))
      .map((i) => ({
        wooProductId: i.wooProductId,
        sku: i.sku,
        name: i.name,
        quantity: i.quantity,
        totalCents: i.totalCents,
      })),
  };
  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}
