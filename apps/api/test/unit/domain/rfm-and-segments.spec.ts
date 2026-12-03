import { describe, expect, it } from 'vitest';
import { DefaultRfmScoringStrategy } from '../../../src/domain/services/rfm-scoring.strategy';
import { AstSegmentEvaluationStrategy } from '../../../src/domain/services/segment-rule.evaluator';

describe('RFM Scoring Strategy & Segment Evaluator', () => {
  const rfm = new DefaultRfmScoringStrategy();
  const evaluator = new AstSegmentEvaluationStrategy();
  const now = new Date('2026-12-03T00:00:00Z');

  it('excludes non-qualifying statuses and soft-deleted orders from LTV and RFM', () => {
    const res = rfm.calculate(
      [
        {
          status: 'cancelled',
          totalCents: 50000,
          refundedCents: 0,
          wooCreatedAt: new Date('2026-12-01T00:00:00Z'),
        },
        {
          status: 'completed',
          totalCents: 20000,
          refundedCents: 0,
          wooCreatedAt: new Date('2026-12-01T00:00:00Z'),
          deletedAt: new Date('2026-12-02T00:00:00Z'),
        },
      ],
      now,
    );
    expect(res.ordersCount).toBe(0);
    expect(res.ltvCents).toBe(0);
    expect(res.rfmSegment).toBe('prospect');
  });

  it('scores champions accurately with net LTV after partial refunds', () => {
    const orders = [0, 5, 10, 20, 30, 40].map((daysAgo) => ({
      status: 'completed' as const,
      totalCents: 12000,
      refundedCents: 2000,
      wooCreatedAt: new Date(now.getTime() - daysAgo * 86400_000),
    }));
    const res = rfm.calculate(orders, now);
    expect(res.ordersCount).toBe(6);
    expect(res.ltvCents).toBe(60000);
    expect(res.rfmRecency).toBe(5);
    expect(res.rfmFrequency).toBe(5);
    expect(res.rfmMonetary).toBe(5);
    expect(res.rfmSegment).toBe('champions');
  });

  it('evaluates AND/OR segment AST conditions safely', () => {
    const ctx = {
      ltvCents: 15000,
      ordersCount: 3,
      rfmRecency: 4,
      rfmFrequency: 3,
      rfmMonetary: 3,
      rfmSegment: 'loyal',
      marketingConsent: true,
      tags: ['VIP', 'Espresso'],
      daysSinceLastOrder: 12,
    };

    expect(
      evaluator.matches(ctx, {
        combinator: 'AND',
        conditions: [
          { field: 'ltvCents', operator: 'gte', value: 10000 },
          { field: 'tags', operator: 'contains', value: 'vip' },
          { field: 'rfmSegment', operator: 'in', value: ['champions', 'loyal'] },
        ],
      }),
    ).toBe(true);

    expect(
      evaluator.matches(ctx, {
        combinator: 'OR',
        conditions: [
          { field: 'ordersCount', operator: 'gt', value: 10 },
          { field: 'daysSinceLastOrder', operator: 'lte', value: 15 },
        ],
      }),
    ).toBe(true);

    expect(
      evaluator.matches(
        { ...ctx, daysSinceLastOrder: null },
        {
          combinator: 'AND',
          conditions: [{ field: 'daysSinceLastOrder', operator: 'gte', value: 60 }],
        },
      ),
    ).toBe(false);
  });
});
