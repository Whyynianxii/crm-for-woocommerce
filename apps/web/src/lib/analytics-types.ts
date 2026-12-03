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
  dailyAnalysis: Array<{
    date: string;
    revenueCents: number;
    ordersCount: number;
    averageOrderValueCents: number;
  }>;
  dayOfWeekAnalysis: Array<{
    dayIndex: number;
    dayName: string;
    ordersCount: number;
    revenueCents: number;
    averageOrderValueCents: number;
  }>;
  orderValueBuckets: Array<{ label: string; count: number; revenueCents: number }>;
  orderStatusBreakdown: Array<{ status: string; count: number; totalCents: number }>;
  highestOrders: OrderExtremumRow[];
  leastOrders: OrderExtremumRow[];
  topCustomers: CustomerExtremumRow[];
  leastCustomers: CustomerExtremumRow[];
  topProducts: Array<{ name: string; sku: string; unitsSold: number; revenueCents: number }>;
  cohorts: Array<{
    cohortMonth: string;
    cohortSize: number;
    retentionByMonth: Record<string, number>;
  }>;
  segmentSizes: Array<{ name: string; count: number }>;
  rfmBreakdown: Array<{ segment: string; count: number }>;
}
