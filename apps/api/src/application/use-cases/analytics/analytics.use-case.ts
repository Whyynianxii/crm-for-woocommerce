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

export interface OrderExtremumRow {
  id: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  status: string;
  currency: string;
  totalCents: number;
  refundedCents: number;
  netCents: number;
  wooCreatedAt: string;
}

export interface CustomerExtremumRow {
  id: string;
  name: string;
  email: string;
  ltvCents: number;
  ordersCount: number;
  rfmSegment: string;
  marketingConsent: boolean;
}

export interface DailyAnalysisRow {
  date: string;
  revenueCents: number;
  ordersCount: number;
  averageOrderValueCents: number;
}

export interface DayOfWeekRow {
  dayIndex: number;
  dayName: string;
  ordersCount: number;
  revenueCents: number;
  averageOrderValueCents: number;
}

export interface AnalyticsOverview {
  totalRevenueCents: number;
  totalOrders: number;
  allOrdersCount: number;
  totalRefundedCents: number;
  refundRate: number;
  highestOrderCents: number;
  leastOrderCents: number;
  activeCustomers: number;
  repeatCustomers: number;
  oneTimeCustomers: number;
  prospectCustomers: number;
  consentedCustomers: number;
  repeatPurchaseRate: number;
  averageOrderValueCents: number;
  revenueByMonth: Array<{ month: string; revenueCents: number; ordersCount: number }>;
  dailyAnalysis: DailyAnalysisRow[];
  dayOfWeekAnalysis: DayOfWeekRow[];
  orderValueBuckets: Array<{ label: string; count: number; revenueCents: number }>;
  orderStatusBreakdown: Array<{ status: string; count: number; totalCents: number }>;
  highestOrders: OrderExtremumRow[];
  leastOrders: OrderExtremumRow[];
  topCustomers: CustomerExtremumRow[];
  leastCustomers: CustomerExtremumRow[];
  topProducts: Array<{ name: string; sku: string; unitsSold: number; revenueCents: number }>;
  cohorts: CohortRow[];
  segmentSizes: Array<{ name: string; count: number }>;
  rfmBreakdown: Array<{ segment: string; count: number }>;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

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

    const activeCustomers = customers.filter((c) => !c.mergedIntoId && !c.anonymizedAt);
    const customerMap = new Map(activeCustomers.map((c) => [c.id, c]));

    const ordersInRange = allOrders.filter((o) => {
      if (params?.from && o.wooCreatedAt < params.from) return false;
      if (params?.to && o.wooCreatedAt > params.to) return false;
      return true;
    });

    const qualifyingOrders = ordersInRange.filter((o) =>
      QUALIFYING_LTV_STATUSES.includes(o.status),
    );

    const netOrderCents = (o: (typeof qualifyingOrders)[number]) =>
      Math.max(0, o.totalCents - o.refundedCents);

    const totalRevenueCents = qualifyingOrders.reduce((sum, o) => sum + netOrderCents(o), 0);
    const totalOrders = qualifyingOrders.length;
    const totalRefundedCents = ordersInRange.reduce((sum, o) => sum + o.refundedCents, 0);
    const grossOrdersTotal = ordersInRange.reduce((sum, o) => sum + o.totalCents, 0);
    const refundRate =
      grossOrdersTotal > 0 ? Number(((totalRefundedCents / grossOrdersTotal) * 100).toFixed(1)) : 0;
    const averageOrderValueCents =
      totalOrders > 0 ? Math.round(totalRevenueCents / totalOrders) : 0;

    // Extremum orders (highest & least qualifying orders)
    const sortedOrdersByNetDesc = [...qualifyingOrders].sort(
      (a, b) => netOrderCents(b) - netOrderCents(a),
    );
    const toOrderExtremum = (o: (typeof qualifyingOrders)[number]): OrderExtremumRow => {
      const cust = customerMap.get(o.customerId);
      const customerName = cust
        ? `${cust.firstName} ${cust.lastName}`.trim() || cust.email || 'Guest'
        : 'Guest';
      return {
        id: o.id,
        orderNumber: o.orderNumber,
        customerId: o.customerId,
        customerName,
        customerEmail: cust?.email ?? '—',
        status: o.status,
        currency: o.currency,
        totalCents: o.totalCents,
        refundedCents: o.refundedCents,
        netCents: netOrderCents(o),
        wooCreatedAt: o.wooCreatedAt.toISOString(),
      };
    };

    const highestOrders = sortedOrdersByNetDesc.slice(0, 5).map(toOrderExtremum);
    const leastOrders = [...sortedOrdersByNetDesc].reverse().slice(0, 5).map(toOrderExtremum);
    const highestOrderCents = highestOrders[0]?.netCents ?? 0;
    const leastOrderCents = leastOrders[0]?.netCents ?? 0;

    // Customer lifecycle & extremum customers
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
    const oneTimeCustomers = orderingCustomersCount - repeatCustomers;
    const prospectCustomers = Math.max(0, activeCustomers.length - orderingCustomersCount);
    const consentedCustomers = activeCustomers.filter(
      (c) => c.marketingConsent && !c.unsubscribedAt,
    ).length;
    const repeatPurchaseRate =
      orderingCustomersCount > 0
        ? Number(((repeatCustomers / orderingCustomersCount) * 100).toFixed(1))
        : 0;

    const toCustomerRow = (c: (typeof activeCustomers)[number]): CustomerExtremumRow => ({
      id: c.id,
      name: `${c.firstName} ${c.lastName}`.trim() || c.email || 'Guest',
      email: c.email ?? 'No email',
      ltvCents: c.ltvCents,
      ordersCount: c.ordersCount,
      rfmSegment: c.rfmSegment,
      marketingConsent: c.marketingConsent && !c.unsubscribedAt,
    });

    const customersByLtvDesc = [...activeCustomers].sort((a, b) => b.ltvCents - a.ltvCents);
    const topCustomers = customersByLtvDesc.slice(0, 5).map(toCustomerRow);
    const orderingActiveCustomers = customersByLtvDesc.filter((c) => c.ordersCount > 0);
    const leastCustomers = (
      orderingActiveCustomers.length > 0
        ? [...orderingActiveCustomers].reverse()
        : [...customersByLtvDesc].reverse()
    )
      .slice(0, 5)
      .map(toCustomerRow);

    // Monthly revenue
    const monthlyMap = new Map<string, { revenueCents: number; ordersCount: number }>();
    for (const o of qualifyingOrders) {
      const month = toYearMonth(o.wooCreatedAt);
      const curr = monthlyMap.get(month) ?? { revenueCents: 0, ordersCount: 0 };
      curr.revenueCents += netOrderCents(o);
      curr.ordersCount += 1;
      monthlyMap.set(month, curr);
    }
    const revenueByMonth = Array.from(monthlyMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, v]) => ({ month, ...v }));

    // Daily analysis
    const dailyMap = new Map<string, { revenueCents: number; ordersCount: number }>();
    for (const o of qualifyingOrders) {
      const day = o.wooCreatedAt.toISOString().slice(0, 10);
      const curr = dailyMap.get(day) ?? { revenueCents: 0, ordersCount: 0 };
      curr.revenueCents += netOrderCents(o);
      curr.ordersCount += 1;
      dailyMap.set(day, curr);
    }
    const dailyAnalysis: DailyAnalysisRow[] = Array.from(dailyMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, v]) => ({
        date,
        revenueCents: v.revenueCents,
        ordersCount: v.ordersCount,
        averageOrderValueCents: v.ordersCount > 0 ? Math.round(v.revenueCents / v.ordersCount) : 0,
      }));

    // Day-of-week analysis (Sun=0..Sat=6, ordered Mon..Sun for business readability)
    const dowTotals = Array.from({ length: 7 }, (_, dayIndex) => ({
      dayIndex,
      dayName: DAY_NAMES[dayIndex],
      ordersCount: 0,
      revenueCents: 0,
      averageOrderValueCents: 0,
    }));
    for (const o of qualifyingOrders) {
      const idx = o.wooCreatedAt.getUTCDay();
      dowTotals[idx].ordersCount += 1;
      dowTotals[idx].revenueCents += netOrderCents(o);
    }
    for (const d of dowTotals) {
      d.averageOrderValueCents = d.ordersCount > 0 ? Math.round(d.revenueCents / d.ordersCount) : 0;
    }
    const dayOfWeekAnalysis = [...dowTotals.slice(1), dowTotals[0]];

    // Order value distribution buckets
    const buckets = [
      { label: '$0 – $50', min: 0, max: 5000, count: 0, revenueCents: 0 },
      { label: '$50 – $100', min: 5000, max: 10000, count: 0, revenueCents: 0 },
      { label: '$100 – $200', min: 10000, max: 20000, count: 0, revenueCents: 0 },
      { label: '$200+', min: 20000, max: Number.POSITIVE_INFINITY, count: 0, revenueCents: 0 },
    ];
    for (const o of qualifyingOrders) {
      const net = netOrderCents(o);
      const bucket =
        buckets.find((b) => net >= b.min && net < b.max) ?? buckets[buckets.length - 1];
      bucket.count += 1;
      bucket.revenueCents += net;
    }
    const orderValueBuckets = buckets.map(({ label, count, revenueCents }) => ({
      label,
      count,
      revenueCents,
    }));

    // Order status breakdown across ALL non-deleted orders in range
    const statusMap = new Map<string, { count: number; totalCents: number }>();
    for (const o of ordersInRange) {
      const curr = statusMap.get(o.status) ?? { count: 0, totalCents: 0 };
      curr.count += 1;
      curr.totalCents += o.totalCents;
      statusMap.set(o.status, curr);
    }
    const orderStatusBreakdown = Array.from(statusMap.entries())
      .sort((a, b) => b[1].count - a[1].count)
      .map(([status, v]) => ({ status, ...v }));

    // Top products across qualifying orders
    const productMap = new Map<
      string,
      { name: string; sku: string; unitsSold: number; revenueCents: number }
    >();
    for (const o of qualifyingOrders) {
      for (const item of o.items ?? []) {
        const key = item.sku || item.name;
        const curr = productMap.get(key) ?? {
          name: item.name,
          sku: item.sku || '—',
          unitsSold: 0,
          revenueCents: 0,
        };
        curr.unitsSold += item.quantity;
        curr.revenueCents += item.totalCents;
        productMap.set(key, curr);
      }
    }
    const topProducts = Array.from(productMap.values())
      .sort((a, b) => b.revenueCents - a.revenueCents)
      .slice(0, 6);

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
      allOrdersCount: ordersInRange.length,
      totalRefundedCents,
      refundRate,
      highestOrderCents,
      leastOrderCents,
      activeCustomers: activeCustomers.length,
      repeatCustomers,
      oneTimeCustomers,
      prospectCustomers,
      consentedCustomers,
      repeatPurchaseRate,
      averageOrderValueCents,
      revenueByMonth,
      dailyAnalysis,
      dayOfWeekAnalysis,
      orderValueBuckets,
      orderStatusBreakdown,
      highestOrders,
      leastOrders,
      topCustomers,
      leastCustomers,
      topProducts,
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
