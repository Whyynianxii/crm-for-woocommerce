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
  healthScore: number;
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

export interface ProactiveInsight {
  id: string;
  severity: 'success' | 'info' | 'warning' | 'danger';
  title: string;
  description: string;
  actionLabel: string;
  actionHref: string;
}

export interface ActivityFeedItem {
  id: string;
  kind: 'order' | 'status' | 'refund';
  title: string;
  subtitle: string;
  href: string;
  occurredAt: string;
}

export interface AnalyticsOverview {
  totalRevenueCents: number;
  grossRevenueCents: number;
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
  avgDaysToSecondOrder: number | null;
  top20RevenueSharePct: number;
  recent7dRevenueCents: number;
  prior7dRevenueCents: number;
  revenueDeltaPct: number | null;
  revenueByMonth: Array<{ month: string; revenueCents: number; ordersCount: number }>;
  dailyAnalysis: DailyAnalysisRow[];
  dayOfWeekAnalysis: DayOfWeekRow[];
  orderValueBuckets: Array<{ label: string; count: number; revenueCents: number }>;
  orderStatusBreakdown: Array<{ status: string; count: number; totalCents: number }>;
  scoreDistribution: Array<{ bucket: string; count: number }>;
  highestOrders: OrderExtremumRow[];
  leastOrders: OrderExtremumRow[];
  topCustomers: CustomerExtremumRow[];
  leastCustomers: CustomerExtremumRow[];
  topProducts: Array<{ name: string; sku: string; unitsSold: number; revenueCents: number }>;
  proactiveInsights: ProactiveInsight[];
  recentActivity: ActivityFeedItem[];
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
    const grossRevenueCents = ordersInRange.reduce((sum, o) => sum + o.totalCents, 0);
    const totalOrders = qualifyingOrders.length;
    const totalRefundedCents = ordersInRange.reduce((sum, o) => sum + o.refundedCents, 0);
    const refundRate =
      grossRevenueCents > 0
        ? Number(((totalRefundedCents / grossRevenueCents) * 100).toFixed(1))
        : 0;
    const averageOrderValueCents =
      totalOrders > 0 ? Math.round(totalRevenueCents / totalOrders) : 0;

    // 7d vs prior 7d momentum (relative to reference now)
    const nowMs = Date.now();
    const dayMs = 86400_000;
    const recent7dRevenueCents = qualifyingOrders
      .filter((o) => nowMs - o.wooCreatedAt.getTime() <= 7 * dayMs)
      .reduce((s, o) => s + netOrderCents(o), 0);
    const prior7dRevenueCents = qualifyingOrders
      .filter((o) => {
        const age = nowMs - o.wooCreatedAt.getTime();
        return age > 7 * dayMs && age <= 14 * dayMs;
      })
      .reduce((s, o) => s + netOrderCents(o), 0);
    const revenueDeltaPct =
      prior7dRevenueCents > 0
        ? Number(
            (((recent7dRevenueCents - prior7dRevenueCents) / prior7dRevenueCents) * 100).toFixed(1),
          )
        : null;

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

    // Customer lifecycle, health score (0-100), Pareto concentration, and time-to-2nd-order
    const ordersPerCustomer = new Map<string, typeof qualifyingOrders>();
    for (const o of qualifyingOrders) {
      const list = ordersPerCustomer.get(o.customerId) ?? [];
      list.push(o);
      ordersPerCustomer.set(o.customerId, list);
    }

    const secondOrderDeltasDays: number[] = [];
    for (const list of ordersPerCustomer.values()) {
      if (list.length >= 2) {
        const sorted = [...list].sort(
          (a, b) => a.wooCreatedAt.getTime() - b.wooCreatedAt.getTime(),
        );
        const diffDays = Math.max(
          0,
          Math.round((sorted[1].wooCreatedAt.getTime() - sorted[0].wooCreatedAt.getTime()) / dayMs),
        );
        secondOrderDeltasDays.push(diffDays);
      }
    }
    const avgDaysToSecondOrder =
      secondOrderDeltasDays.length > 0
        ? Math.round(
            secondOrderDeltasDays.reduce((s, d) => s + d, 0) / secondOrderDeltasDays.length,
          )
        : null;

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

    const computeHealthScore = (c: (typeof activeCustomers)[number]): number => {
      const weighted =
        ((c.rfmMonetary / 5) * 0.4 + (c.rfmFrequency / 5) * 0.3 + (c.rfmRecency / 5) * 0.3) * 100;
      return Math.min(100, Math.max(0, Math.round(weighted)));
    };

    const toCustomerRow = (c: (typeof activeCustomers)[number]): CustomerExtremumRow => ({
      id: c.id,
      name: `${c.firstName} ${c.lastName}`.trim() || c.email || 'Guest',
      email: c.email ?? 'No email',
      ltvCents: c.ltvCents,
      ordersCount: c.ordersCount,
      rfmSegment: c.rfmSegment,
      healthScore: computeHealthScore(c),
      marketingConsent: c.marketingConsent && !c.unsubscribedAt,
    });

    const customersByLtvDesc = [...activeCustomers].sort((a, b) => b.ltvCents - a.ltvCents);
    const top20Count = Math.max(1, Math.ceil(customersByLtvDesc.length * 0.2));
    const totalCustomerLtv = customersByLtvDesc.reduce((s, c) => s + c.ltvCents, 0);
    const top20Ltv = customersByLtvDesc.slice(0, top20Count).reduce((s, c) => s + c.ltvCents, 0);
    const top20RevenueSharePct =
      totalCustomerLtv > 0 ? Math.round((top20Ltv / totalCustomerLtv) * 100) : 0;

    const topCustomers = customersByLtvDesc.slice(0, 10).map(toCustomerRow);
    const orderingActiveCustomers = customersByLtvDesc.filter((c) => c.ordersCount > 0);
    const leastCustomers = (
      orderingActiveCustomers.length > 0
        ? [...orderingActiveCustomers].reverse()
        : [...customersByLtvDesc].reverse()
    )
      .slice(0, 5)
      .map(toCustomerRow);

    // Health Score Distribution (0-20, 21-40, 41-60, 61-80, 81-100)
    const scoreBuckets: Record<string, number> = {
      '0-20': 0,
      '21-40': 0,
      '41-60': 0,
      '61-80': 0,
      '81-100': 0,
    };
    for (const c of activeCustomers) {
      const s = computeHealthScore(c);
      if (s <= 20) scoreBuckets['0-20']++;
      else if (s <= 40) scoreBuckets['21-40']++;
      else if (s <= 60) scoreBuckets['41-60']++;
      else if (s <= 80) scoreBuckets['61-80']++;
      else scoreBuckets['81-100']++;
    }
    const scoreDistribution = Object.entries(scoreBuckets).map(([bucket, count]) => ({
      bucket,
      count,
    }));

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

    // Day-of-week analysis (Mon..Sun)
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

    // Order status breakdown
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

    // Top products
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

    // Proactive CRM Intelligence Insights (inspired by SmartCRM AI + WooCommerce domain signals)
    const proactiveInsights: ProactiveInsight[] = [];
    const atRisk = activeCustomers.filter(
      (c) => c.rfmSegment === 'at_risk' || c.rfmSegment === 'hibernating',
    );
    if (atRisk.length > 0) {
      proactiveInsights.push({
        id: 'at-risk',
        severity: 'danger',
        title: `${atRisk.length} At-Risk / Hibernating Customer(s)`,
        description: `Customers with prior orders who are slipping away. Trigger a 60-day win-back or AI Outreach draft.`,
        actionLabel: 'Inspect At-Risk',
        actionHref: '/customers',
      });
    }
    const processingOrders = ordersInRange.filter(
      (o) => o.status === 'processing' || o.status === 'pending' || o.status === 'on-hold',
    );
    if (processingOrders.length > 0) {
      proactiveInsights.push({
        id: 'fulfillment-queue',
        severity: 'warning',
        title: `${processingOrders.length} Open Order(s) Awaiting Fulfillment`,
        description: `Add shipment tracking or mark completed to push updates back to WooCommerce and notify buyers.`,
        actionLabel: 'Open Fulfillment Queue',
        actionHref: '/orders',
      });
    }
    if (revenueDeltaPct !== null) {
      proactiveInsights.push({
        id: 'weekly-momentum',
        severity: revenueDeltaPct >= 0 ? 'success' : 'warning',
        title: `7-Day Revenue ${revenueDeltaPct >= 0 ? 'Up' : 'Down'} ${Math.abs(revenueDeltaPct)}%`,
        description: `Last 7 days generated $${(recent7dRevenueCents / 100).toFixed(2)} vs $${(prior7dRevenueCents / 100).toFixed(2)} in the prior 7-day window.`,
        actionLabel: 'View Day Analysis',
        actionHref: '/analysis/orders',
      });
    }
    if (top20RevenueSharePct >= 55 && activeCustomers.length >= 3) {
      proactiveInsights.push({
        id: 'pareto-concentration',
        severity: 'info',
        title: `Top 20% Drive ${top20RevenueSharePct}% of Revenue`,
        description: `High Pareto concentration—protect top spenders with VIP tags and convert ${oneTimeCustomers} one-time buyer(s).`,
        actionLabel: 'View Customer Analysis',
        actionHref: '/analysis/customers',
      });
    }

    // Recent activity feed
    const recentActivity: ActivityFeedItem[] = [...ordersInRange]
      .sort((a, b) => b.wooCreatedAt.getTime() - a.wooCreatedAt.getTime())
      .slice(0, 8)
      .map((o) => {
        const cust = customerMap.get(o.customerId);
        const custName = cust
          ? `${cust.firstName} ${cust.lastName}`.trim() || cust.email || 'Guest'
          : 'Guest';
        return {
          id: o.id,
          kind: o.refundedCents > 0 ? 'refund' : o.status === 'completed' ? 'order' : 'status',
          title: `Order #${o.orderNumber} (${o.status}) · $${(o.totalCents / 100).toFixed(2)}`,
          subtitle: `${custName} · ${o.items?.[0]?.name ?? 'WooCommerce order'}`,
          href: `/orders/${o.id}`,
          occurredAt: o.wooCreatedAt.toISOString(),
        };
      });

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
      grossRevenueCents,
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
      avgDaysToSecondOrder,
      top20RevenueSharePct,
      recent7dRevenueCents,
      prior7dRevenueCents,
      revenueDeltaPct,
      revenueByMonth,
      dailyAnalysis,
      dayOfWeekAnalysis,
      orderValueBuckets,
      orderStatusBreakdown,
      scoreDistribution,
      highestOrders,
      leastOrders,
      topCustomers,
      leastCustomers,
      topProducts,
      proactiveInsights,
      recentActivity,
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
