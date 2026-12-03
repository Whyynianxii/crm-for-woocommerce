'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { Badge, Button, Card, EmptyState, StatCard } from '@/components/ui';
import { apiFetch, formatMoney } from '@/lib/api';

interface AnalyticsOverview {
  totalRevenueCents: number;
  totalOrders: number;
  activeCustomers: number;
  repeatCustomers: number;
  repeatPurchaseRate: number;
  averageOrderValueCents: number;
  revenueByMonth: Array<{ month: string; revenueCents: number; ordersCount: number }>;
  cohorts: Array<{
    cohortMonth: string;
    cohortSize: number;
    retentionByMonth: Record<string, number>;
  }>;
  segmentSizes: Array<{ name: string; count: number }>;
  rfmBreakdown: Array<{ segment: string; count: number }>;
}

export default function DashboardPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['analytics-overview'],
    queryFn: () => apiFetch<AnalyticsOverview>('/analytics/overview'),
  });

  const maxRev = Math.max(1, ...(data?.revenueByMonth.map((m) => m.revenueCents) ?? [1]));

  return (
    <AppShell
      title="Analytics & CRM Overview"
      subtitle="Qualifying WooCommerce revenue, repeat purchase rate, cohort retention, and RFM segments."
      actions={
        <Link href="/customers">
          <Button>Browse Customers</Button>
        </Link>
      }
    >
      {isLoading || !data ? (
        <p className="text-sm text-slate-500">Loading analytics...</p>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Net Revenue"
              value={formatMoney(data.totalRevenueCents)}
              hint={`${data.totalOrders} qualifying orders`}
            />
            <StatCard
              label="Active Customers"
              value={String(data.activeCustomers)}
              hint={`${data.repeatCustomers} repeat buyers`}
            />
            <StatCard
              label="Repeat Purchase Rate"
              value={`${data.repeatPurchaseRate}%`}
              hint="Customers with 2+ qualifying orders"
            />
            <StatCard
              label="Average Order Value"
              value={formatMoney(data.averageOrderValueCents)}
              hint="Net of refunds"
            />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card className="p-6">
              <h2 className="text-base font-semibold text-slate-900">Revenue by Month</h2>
              <div className="mt-4 space-y-3">
                {data.revenueByMonth.length === 0 ? (
                  <EmptyState
                    title="No revenue yet"
                    description="Trigger a WooCommerce backfill or webhook to populate revenue."
                  />
                ) : (
                  data.revenueByMonth.map((row) => (
                    <div key={row.month} className="space-y-1">
                      <div className="flex justify-between text-xs font-medium text-slate-700">
                        <span>{row.month}</span>
                        <span>
                          {formatMoney(row.revenueCents)} ({row.ordersCount} orders)
                        </span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-indigo-600"
                          style={{ width: `${Math.round((row.revenueCents / maxRev) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Card>

            <Card className="p-6">
              <h2 className="text-base font-semibold text-slate-900">
                Segments & RFM Distribution
              </h2>
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Saved Segments
                  </p>
                  <ul className="mt-2 space-y-2">
                    {data.segmentSizes.map((s) => (
                      <li
                        key={s.name}
                        className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm"
                      >
                        <span className="truncate font-medium text-slate-800">{s.name}</span>
                        <Badge variant="indigo">{s.count}</Badge>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    RFM Tiers
                  </p>
                  <ul className="mt-2 space-y-2">
                    {data.rfmBreakdown.map((r) => (
                      <li
                        key={r.segment}
                        className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm"
                      >
                        <span className="capitalize text-slate-700">
                          {r.segment.replace(/_/g, ' ')}
                        </span>
                        <Badge variant="emerald">{r.count}</Badge>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </Card>
          </div>

          <Card className="p-6">
            <h2 className="text-base font-semibold text-slate-900">
              Monthly Cohort Retention (Anchored to First Qualifying Order)
            </h2>
            {data.cohorts.length === 0 ? (
              <div className="mt-4">
                <EmptyState
                  title="No cohort data yet"
                  description="Cohorts appear once qualifying WooCommerce orders are synced."
                />
              </div>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <th className="py-2 pr-4">Cohort Month</th>
                      <th className="py-2 pr-4">Size</th>
                      <th className="py-2 pr-4">M+0</th>
                      <th className="py-2 pr-4">M+1</th>
                      <th className="py-2 pr-4">M+2</th>
                      <th className="py-2">M+3</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.cohorts.map((c) => (
                      <tr key={c.cohortMonth}>
                        <td className="py-2.5 pr-4 font-medium text-slate-900">{c.cohortMonth}</td>
                        <td className="py-2.5 pr-4 text-slate-600">{c.cohortSize}</td>
                        {['M+0', 'M+1', 'M+2', 'M+3'].map((m) => (
                          <td key={m} className="py-2.5 pr-4">
                            {c.retentionByMonth[m] !== undefined ? (
                              <Badge variant="indigo">{c.retentionByMonth[m]}%</Badge>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
    </AppShell>
  );
}
