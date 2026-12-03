import { OrderStatus, QUALIFYING_LTV_STATUSES, RfmSegment } from '@crm/shared';

export interface QualifyingOrderSummary {
  status: OrderStatus;
  totalCents: number;
  refundedCents: number;
  wooCreatedAt: Date;
  deletedAt?: Date | null;
}

export interface RfmResult {
  ordersCount: number;
  ltvCents: number;
  rfmRecency: number;
  rfmFrequency: number;
  rfmMonetary: number;
  rfmSegment: RfmSegment;
  lastQualifyingOrderAt: Date | null;
}

export interface RfmScoringStrategy {
  calculate(orders: QualifyingOrderSummary[], referenceDate?: Date): RfmResult;
}

export class DefaultRfmScoringStrategy implements RfmScoringStrategy {
  calculate(orders: QualifyingOrderSummary[], referenceDate: Date = new Date()): RfmResult {
    const qualifying = orders.filter(
      (o) => !o.deletedAt && QUALIFYING_LTV_STATUSES.includes(o.status),
    );

    if (qualifying.length === 0) {
      return {
        ordersCount: 0,
        ltvCents: 0,
        rfmRecency: 1,
        rfmFrequency: 1,
        rfmMonetary: 1,
        rfmSegment: 'prospect',
        lastQualifyingOrderAt: null,
      };
    }

    const ordersCount = qualifying.length;
    const ltvCents = qualifying.reduce(
      (sum, o) => sum + Math.max(0, o.totalCents - o.refundedCents),
      0,
    );

    const lastOrderAt = qualifying.reduce(
      (latest, o) => (o.wooCreatedAt > latest ? o.wooCreatedAt : latest),
      qualifying[0].wooCreatedAt,
    );

    const daysSinceLastOrder = Math.max(
      0,
      Math.floor((referenceDate.getTime() - lastOrderAt.getTime()) / (1000 * 60 * 60 * 24)),
    );

    const rfmRecency = this.scoreRecency(daysSinceLastOrder);
    const rfmFrequency = this.scoreFrequency(ordersCount);
    const rfmMonetary = this.scoreMonetary(ltvCents);
    const rfmSegment = this.classifySegment(rfmRecency, rfmFrequency, rfmMonetary, ordersCount);

    return {
      ordersCount,
      ltvCents,
      rfmRecency,
      rfmFrequency,
      rfmMonetary,
      rfmSegment,
      lastQualifyingOrderAt: lastOrderAt,
    };
  }

  private scoreRecency(days: number): number {
    if (days <= 14) return 5;
    if (days <= 30) return 4;
    if (days <= 60) return 3;
    if (days <= 120) return 2;
    return 1;
  }

  private scoreFrequency(count: number): number {
    if (count >= 6) return 5;
    if (count >= 4) return 4;
    if (count >= 3) return 3;
    if (count === 2) return 2;
    return 1;
  }

  private scoreMonetary(cents: number): number {
    if (cents >= 50000) return 5;
    if (cents >= 25000) return 4;
    if (cents >= 10000) return 3;
    if (cents >= 4000) return 2;
    return 1;
  }

  private classifySegment(r: number, f: number, m: number, ordersCount: number): RfmSegment {
    if (r >= 4 && f >= 4 && m >= 4) return 'champions';
    if (r >= 3 && f >= 3) return 'loyal';
    if (ordersCount === 1 && r >= 4) return 'new_customers';
    if (r >= 3 && f >= 1 && m >= 2) return 'potential_loyalist';
    if (r <= 2 && (f >= 3 || m >= 3)) return 'at_risk';
    if (r <= 2 && f <= 2) return 'hibernating';
    return 'potential_loyalist';
  }
}
