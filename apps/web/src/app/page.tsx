'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { AreaTrendChart, VerticalBarChart } from '@/components/charts';
import { Badge, Button, Card, EmptyState, StatCard } from '@/components/ui';
import { AnalyticsOverview } from '@/lib/analytics-types';
import { apiFetch, formatMoney } from '@/lib/api';

export default function DashboardPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['analytics-overview'],
    queryFn: () => apiFetch<AnalyticsOverview>('/analytics/overview'),
  });

  return (
    <AppShell
      title="Analytics & CRM Overview"
      subtitle="Qualifying WooCommerce revenue, daily trends, repeat purchase rate, cohort retention, and RFM segments."
      actions={
        <>
          <Link href="/analysis/orders">
            <Button variant="secondary">Order & Day Analysis</Button>
          </Link>
          <Link href="/analysis/customers">
            <Button variant="secondary">Customer Analysis</Button>
          </Link>
          <Link href="/customers">
            <Button>Browse Customers</Button>
          </Link>
        </>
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
              hint={`${data.repeatCustomers} repeat · ${data.repeatPurchaseRate}% repeat rate`}
            />
            <StatCard
              label="Highest / Least Order"
              value={formatMoney(data.highestOrderCents)}
              hint={`Least qualifying order: ${formatMoney(data.leastOrderCents)}`}
            />
            <StatCard
              label="Average Order Value"
              value={formatMoney(data.averageOrderValueCents)}
              hint={`Refund rate: ${data.refundRate}%`}
            />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card className="p-6">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">Daily Revenue Trend</h2>
                <Link
                  href="/analysis/orders"
                  className="text-xs font-medium text-indigo-600 hover:underline"
                >
                  Full Day Analysis →
                </Link>
              </div>
              <div className="mt-4">
                <AreaTrendChart
                  points={data.dailyAnalysis.map((d) => ({
                    label: d.date,
                    value: d.revenueCents,
                    tooltip: `${formatMoney(d.revenueCents)} across ${d.ordersCount} order(s) (AOV ${formatMoney(d.averageOrderValueCents)})`,
                  }))}
                />
              </div>
            </Card>

            <Card className="p-6">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">Orders by Day of Week</h2>
                <Link
                  href="/analysis/orders"
                  className="text-xs font-medium text-indigo-600 hover:underline"
                >
                  View Breakdown →
                </Link>
              </div>
              <div className="mt-4">
                <VerticalBarChart
                  color="#059669"
                  bars={data.dayOfWeekAnalysis.map((d) => ({
                    label: d.dayName,
                    value: d.revenueCents,
                    secondaryValue: d.ordersCount,
                    tooltip: `${d.ordersCount} order(s) · ${formatMoney(d.revenueCents)} revenue`,
                  }))}
                />
              </div>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card className="p-6">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">
                  Segments & RFM Distribution
                </h2>
                <Link
                  href="/analysis/customers"
                  className="text-xs font-medium text-indigo-600 hover:underline"
                >
                  Customer Analysis →
                </Link>
              </div>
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
                          <td className="py-2.5 pr-4 font-medium text-slate-900">
                            {c.cohortMonth}
                          </td>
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
        </div>
      )}
    </AppShell>
  );
}
