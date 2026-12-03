import { QUALIFYING_LTV_STATUSES } from '@crm/shared';
import {
  CustomerRepository,
  OrderRepository,
  SegmentRepository,
} from '../../ports/repositories.port';
import { SegmentUseCase } from '../segments/segment.use-case';

export interface CohortRow {
  cohortMonth: string;
  cohortSize: number;
  retentionByMonth: Record<string, number>;
}

export interface AnalyticsOverview {
  totalRevenueCents: number;
  totalOrders: number;
  activeCustomers: number;
  repeatCustomers: number;
  repeatPurchaseRate: number;
  averageOrderValueCents: number;
  revenueByMonth: Array<{ month: string; revenueCents: number; ordersCount: number }>;
  cohorts: CohortRow[];
  segmentSizes: Array<{ name: string; count: number }>;
  rfmBreakdown: Array<{ segment: string; count: number }>;
}

export class AnalyticsUseCase {
  constructor(
    private readonly storeId: string,
    private readonly customerRepo: CustomerRepository,
    private readonly orderRepo: OrderRepository,
    private readonly segmentRepo: SegmentRepository,
  ) {}

  async getOverview(params?: { from?: Date; to?: Date }): Promise<AnalyticsOverview> {
    const [customers, allOrders] = await Promise.all([
      this.customerRepo.listAllActive(this.storeId),
      this.orderRepo.listAllNonDeleted(this.storeId),
    ]);

    const activeCustomers = customers.filter((c) => !c.mergedIntoId);
    const qualifyingOrders = allOrders.filter((o) => {
      if (!QUALIFYING_LTV_STATUSES.includes(o.status)) return false;
      if (params?.from && o.wooCreatedAt < params.from) return false;
      if (params?.to && o.wooCreatedAt > params.to) return false;
      return true;
    });

    const totalRevenueCents = qualifyingOrders.reduce(
      (sum, o) => sum + Math.max(0, o.totalCents - o.refundedCents),
      0,
    );
    const totalOrders = qualifyingOrders.length;
    const averageOrderValueCents =
      totalOrders > 0 ? Math.round(totalRevenueCents / totalOrders) : 0;

    const ordersPerCustomer = new Map<string, typeof qualifyingOrders>();
    for (const o of qualifyingOrders) {
      const list = ordersPerCustomer.get(o.customerId) ?? [];
      list.push(o);
      ordersPerCustomer.set(o.customerId, list);
    }

    const orderingCustomersCount = ordersPerCustomer.size;
    const repeatCustomers = Array.from(ordersPerCustomer.values()).filter(
      (list) => list.length >= 2,
    ).length;
    const repeatPurchaseRate =
      orderingCustomersCount > 0
        ? Number(((repeatCustomers / orderingCustomersCount) * 100).toFixed(1))
        : 0;

    // Revenue by month
    const monthlyMap = new Map<string, { revenueCents: number; ordersCount: number }>();
    for (const o of qualifyingOrders) {
      const month = toYearMonth(o.wooCreatedAt);
      const curr = monthlyMap.get(month) ?? { revenueCents: 0, ordersCount: 0 };
      curr.revenueCents += Math.max(0, o.totalCents - o.refundedCents);
      curr.ordersCount += 1;
      monthlyMap.set(month, curr);
    }
    const revenueByMonth = Array.from(monthlyMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, v]) => ({ month, ...v }));

    // Monthly cohorts anchored to first qualifying order month
    const cohortMembers = new Map<string, Set<string>>();
    const customerFirstMonth = new Map<string, string>();
    for (const [custId, list] of ordersPerCustomer.entries()) {
      const sorted = [...list].sort((a, b) => a.wooCreatedAt.getTime() - b.wooCreatedAt.getTime());
      const firstMonth = toYearMonth(sorted[0].wooCreatedAt);
      customerFirstMonth.set(custId, firstMonth);
      const set = cohortMembers.get(firstMonth) ?? new Set<string>();
      set.add(custId);
      cohortMembers.set(firstMonth, set);
    }

    const cohortActivity = new Map<string, Map<string, Set<string>>>();
    for (const o of qualifyingOrders) {
      const firstMonth = customerFirstMonth.get(o.customerId);
      if (!firstMonth) continue;
      const orderMonth = toYearMonth(o.wooCreatedAt);
      const offset = `M+${monthDiff(firstMonth, orderMonth)}`;
      const map = cohortActivity.get(firstMonth) ?? new Map<string, Set<string>>();
      const activeSet = map.get(offset) ?? new Set<string>();
      activeSet.add(o.customerId);
      map.set(offset, activeSet);
      cohortActivity.set(firstMonth, map);
    }

    const cohorts: CohortRow[] = Array.from(cohortMembers.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([cohortMonth, members]) => {
        const size = members.size;
        const activity = cohortActivity.get(cohortMonth) ?? new Map();
        const retentionByMonth: Record<string, number> = {};
        for (const [offset, activeSet] of activity.entries()) {
          retentionByMonth[offset] = Math.round((activeSet.size / size) * 100);
        }
        return { cohortMonth, cohortSize: size, retentionByMonth };
      });

    // Segment sizes
    const segmentUseCase = new SegmentUseCase(
      this.storeId,
      this.segmentRepo,
      this.customerRepo,
      this.orderRepo,
    );
    const segments = await segmentUseCase.listSegments();
    const segmentSizes = segments.map((s) => ({ name: s.name, count: s.matchedCount }));

    // RFM breakdown
    const rfmCounts = new Map<string, number>();
    for (const c of activeCustomers) {
      rfmCounts.set(c.rfmSegment, (rfmCounts.get(c.rfmSegment) ?? 0) + 1);
    }
    const rfmBreakdown = Array.from(rfmCounts.entries()).map(([segment, count]) => ({
      segment,
      count,
    }));

    return {
      totalRevenueCents,
      totalOrders,
      activeCustomers: activeCustomers.length,
      repeatCustomers,
      repeatPurchaseRate,
      averageOrderValueCents,
      revenueByMonth,
      cohorts,
      segmentSizes,
      rfmBreakdown,
    };
  }
}

function toYearMonth(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function monthDiff(fromYm: string, toYm: string): number {
  const [fy, fm] = fromYm.split('-').map(Number);
  const [ty, tm] = toYm.split('-').map(Number);
  return Math.max(0, (ty - fy) * 12 + (tm - fm));
}
