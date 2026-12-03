'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { DonutChart, HorizontalBarChart, VerticalBarChart } from '@/components/charts';
import { Badge, Button, Card, StatCard } from '@/components/ui';
import { AnalyticsOverview } from '@/lib/analytics-types';
import { apiFetch, formatMoney } from '@/lib/api';

export default function CustomerAnalysisPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['customer-analysis'],
    queryFn: () => apiFetch<AnalyticsOverview>('/analytics/overview'),
  });

  const consentPct =
    data && data.activeCustomers > 0
      ? Math.round((data.consentedCustomers / data.activeCustomers) * 100)
      : 0;

  return (
    <AppShell
      title="Customer & Product Analysis"
      subtitle="Compare highest-LTV vs lowest-spend buyers, 0–100 health scores, Pareto revenue share, repeat velocity, and top products."
      actions={
        <Link href="/customers">
          <Button>Open Directory</Button>
        </Link>
      }
    >
      {isLoading || !data ? (
        <p className="text-sm text-slate-500">Loading customer analysis...</p>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Top Customer LTV"
              value={formatMoney(data.topCustomers[0]?.ltvCents ?? 0)}
              hint={`${data.topCustomers[0]?.name ?? '—'} (Top 20% = ${data.top20RevenueSharePct}% rev)`}
            />
            <StatCard
              label="Least Spend Buyer"
              value={formatMoney(data.leastCustomers[0]?.ltvCents ?? 0)}
              hint={data.leastCustomers[0]?.name ?? '—'}
            />
            <StatCard
              label="Repeat Buyers"
              value={`${data.repeatCustomers} / ${data.activeCustomers}`}
              hint={
                data.avgDaysToSecondOrder !== null
                  ? `${data.repeatPurchaseRate}% repeat · ~${data.avgDaysToSecondOrder}d to 2nd order`
                  : `${data.repeatPurchaseRate}% repeat purchase rate`
              }
            />
            <StatCard
              label="Email Reachable"
              value={`${consentPct}%`}
              hint={`${data.consentedCustomers} opted-in customers`}
            />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <Card className="p-6">
              <h2 className="text-base font-semibold text-slate-900">
                Customer Lifecycle Breakdown
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Repeat buyers vs one-time buyers vs zero-order prospects.
              </p>
              <div className="mt-5">
                <DonutChart
                  slices={[
                    {
                      label: 'Repeat Buyers (2+ orders)',
                      value: data.repeatCustomers,
                      color: '#4f46e5',
                    },
                    { label: 'One-Time Buyers', value: data.oneTimeCustomers, color: '#059669' },
                    {
                      label: 'Prospects (0 qualifying)',
                      value: data.prospectCustomers,
                      color: '#f59e0b',
                    },
                  ]}
                />
              </div>
            </Card>

            <Card className="p-6">
              <h2 className="text-base font-semibold text-slate-900">
                Customer Health Score (0–100)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Weighted score: 40% Spend + 30% Frequency + 30% Recency.
              </p>
              <div className="mt-4">
                <VerticalBarChart
                  color="#059669"
                  bars={data.scoreDistribution.map((s) => ({
                    label: s.bucket,
                    value: s.count,
                    secondaryValue: s.count,
                    tooltip: `Health Score ${s.bucket}: ${s.count} customer(s)`,
                  }))}
                />
              </div>
            </Card>

            <Card className="p-6">
              <h2 className="text-base font-semibold text-slate-900">RFM Segment Distribution</h2>
              <p className="mt-0.5 text-xs text-slate-500">Customers grouped by RFM tier.</p>
              <div className="mt-4">
                <VerticalBarChart
                  color="#4f46e5"
                  bars={data.rfmBreakdown.map((r) => ({
                    label: r.segment.replace(/_/g, ' ').slice(0, 11),
                    value: r.count,
                    secondaryValue: r.count,
                    tooltip: `${r.segment.replace(/_/g, ' ')}: ${r.count} customer(s)`,
                  }))}
                />
              </div>
            </Card>
          </div>

          <Card className="p-6">
            <h2 className="text-base font-semibold text-slate-900">
              Top 10 Customers by Lifetime Spending
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Pareto share: top 20% of customers contribute {data.top20RevenueSharePct}% of total
              customer LTV.
            </p>
            <div className="mt-4">
              <HorizontalBarChart
                items={data.topCustomers.map((c) => ({
                  label: `${c.name} (${c.ordersCount} orders · Score ${c.healthScore})`,
                  value: c.ltvCents,
                  valueLabel: formatMoney(c.ltvCents),
                }))}
              />
            </div>
          </Card>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card className="p-6">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">
                  Highest-LTV Customers (Top 10)
                </h2>
                <Badge variant="emerald">VIP Leaders</Badge>
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Customer</th>
                      <th className="py-2 pr-3">Score</th>
                      <th className="py-2 pr-3">Orders</th>
                      <th className="py-2 text-right">LTV</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.topCustomers.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3">
                          <Link
                            href={`/customers/${c.id}`}
                            className="font-semibold text-indigo-600 hover:underline"
                          >
                            {c.name}
                          </Link>
                          <p className="text-xs text-slate-500">{c.email}</p>
                        </td>
                        <td className="py-2.5 pr-3">
                          <Badge variant={c.healthScore >= 70 ? 'emerald' : 'indigo'}>
                            {c.healthScore}/100
                          </Badge>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-700">{c.ordersCount}</td>
                        <td className="py-2.5 text-right font-semibold text-emerald-700">
                          {formatMoney(c.ltvCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card className="p-6">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">
                  Lowest-Spend Customers (Least LTV)
                </h2>
                <Badge variant="amber">Upsell Targets</Badge>
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Customer</th>
                      <th className="py-2 pr-3">Score</th>
                      <th className="py-2 pr-3">Orders</th>
                      <th className="py-2 text-right">LTV</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.leastCustomers.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3">
                          <Link
                            href={`/customers/${c.id}`}
                            className="font-semibold text-indigo-600 hover:underline"
                          >
                            {c.name}
                          </Link>
                          <p className="text-xs text-slate-500">{c.email}</p>
                        </td>
                        <td className="py-2.5 pr-3">
                          <Badge variant="neutral">{c.healthScore}/100</Badge>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-700">{c.ordersCount}</td>
                        <td className="py-2.5 text-right font-semibold text-amber-700">
                          {formatMoney(c.ltvCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          <Card className="p-6">
            <h2 className="text-base font-semibold text-slate-900">Top WooCommerce Products</h2>
            <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-2">
              <VerticalBarChart
                color="#059669"
                bars={data.topProducts.map((p) => ({
                  label: p.sku || p.name.slice(0, 8),
                  value: p.revenueCents,
                  secondaryValue: p.unitsSold,
                  tooltip: `${p.name}: ${p.unitsSold} unit(s) · ${formatMoney(p.revenueCents)}`,
                }))}
              />
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-3">Product</th>
                    <th className="py-2 pr-3">SKU</th>
                    <th className="py-2 pr-3">Units</th>
                    <th className="py-2 text-right">Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.topProducts.map((p) => (
                    <tr key={p.sku + p.name}>
                      <td className="py-2 pr-3 font-medium text-slate-900">{p.name}</td>
                      <td className="py-2 pr-3 font-mono text-xs text-slate-500">{p.sku}</td>
                      <td className="py-2 pr-3 text-slate-700">{p.unitsSold}</td>
                      <td className="py-2 text-right font-semibold text-slate-900">
                        {formatMoney(p.revenueCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </AppShell>
  );
}
