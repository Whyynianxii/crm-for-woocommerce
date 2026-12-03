'use client';

import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import Link from 'next/link';
import React, { useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { AreaTrendChart, VerticalBarChart } from '@/components/charts';
import { Badge, Button, Card, Input, StatCard } from '@/components/ui';
import { AnalyticsOverview } from '@/lib/analytics-types';
import { apiFetch, formatDate, formatMoney } from '@/lib/api';

export default function OrderAnalysisPage() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['order-analysis', from, to],
    queryFn: () => {
      const params = new URLSearchParams();
      if (from) params.set('from', from);
      if (to) params.set('to', `${to}T23:59:59Z`);
      const qs = params.toString();
      return apiFetch<AnalyticsOverview>(`/analytics/overview${qs ? `?${qs}` : ''}`);
    },
  });

  function downloadDailyCsv() {
    if (!data) return;
    const rows = [
      'date,ordersCount,revenueUsd,averageOrderValueUsd',
      ...data.dailyAnalysis.map(
        (d) =>
          `${d.date},${d.ordersCount},${(d.revenueCents / 100).toFixed(2)},${(d.averageOrderValueCents / 100).toFixed(2)}`,
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'daily-order-analysis.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  const peakDay =
    data?.dayOfWeekAnalysis.reduce(
      (best, curr) => (curr.revenueCents > best.revenueCents ? curr : best),
      data.dayOfWeekAnalysis[0],
    ) ?? null;

  return (
    <AppShell
      title="Order & Day Analysis"
      subtitle="Inspect daily revenue curves, peak shopping days, order size buckets, highest orders, and least orders."
      actions={
        <>
          <Button variant="secondary" onClick={downloadDailyCsv} disabled={!data}>
            <Download className="h-4 w-4" />
            Export Daily CSV
          </Button>
          <Link href="/orders">
            <Button>All Orders</Button>
          </Link>
        </>
      }
    >
      <div className="space-y-6">
        <Card className="p-4">
          <div className="flex flex-wrap items-end gap-4">
            <div>
              <label htmlFor="from-date" className="mb-1 block text-xs font-medium text-slate-600">
                From Date
              </label>
              <Input
                id="from-date"
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="to-date" className="mb-1 block text-xs font-medium text-slate-600">
                To Date
              </label>
              <Input id="to-date" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            {(from || to) && (
              <Button
                variant="ghost"
                onClick={() => {
                  setFrom('');
                  setTo('');
                }}
              >
                Reset Range
              </Button>
            )}
          </div>
        </Card>

        {isLoading || !data ? (
          <p className="text-sm text-slate-500">Loading order & day analysis...</p>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard
                label="Highest Order"
                value={formatMoney(data.highestOrderCents)}
                hint={
                  data.highestOrders[0]
                    ? `#${data.highestOrders[0].orderNumber} · ${data.highestOrders[0].customerName}`
                    : 'No qualifying orders'
                }
              />
              <StatCard
                label="Least Order"
                value={formatMoney(data.leastOrderCents)}
                hint={
                  data.leastOrders[0]
                    ? `#${data.leastOrders[0].orderNumber} · ${data.leastOrders[0].customerName}`
                    : 'No qualifying orders'
                }
              />
              <StatCard
                label="Peak Shopping Day"
                value={peakDay && peakDay.ordersCount > 0 ? peakDay.dayName : '—'}
                hint={
                  peakDay && peakDay.ordersCount > 0
                    ? `${formatMoney(peakDay.revenueCents)} (${peakDay.ordersCount} orders)`
                    : 'No day data'
                }
              />
              <StatCard
                label="Total Refunded"
                value={formatMoney(data.totalRefundedCents)}
                hint={`${data.refundRate}% of gross order volume`}
              />
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <Card className="p-6">
                <h2 className="text-base font-semibold text-slate-900">Day-by-Day Revenue Trend</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Net qualifying order revenue plotted chronologically by day.
                </p>
                <div className="mt-4">
                  <AreaTrendChart
                    points={data.dailyAnalysis.map((d) => ({
                      label: d.date,
                      value: d.revenueCents,
                      tooltip: `${formatMoney(d.revenueCents)} · ${d.ordersCount} order(s) · AOV ${formatMoney(d.averageOrderValueCents)}`,
                    }))}
                  />
                </div>
              </Card>

              <Card className="p-6">
                <h2 className="text-base font-semibold text-slate-900">
                  Day-of-Week Analysis (Mon – Sun)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Bar height = revenue; number above bar = order count.
                </p>
                <div className="mt-4">
                  <VerticalBarChart
                    color="#0284c7"
                    bars={data.dayOfWeekAnalysis.map((d) => ({
                      label: d.dayName,
                      value: d.revenueCents,
                      secondaryValue: d.ordersCount,
                      tooltip: `${d.ordersCount} order(s) · ${formatMoney(d.revenueCents)} · AOV ${formatMoney(d.averageOrderValueCents)}`,
                    }))}
                  />
                </div>
              </Card>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <Card className="p-6">
                <h2 className="text-base font-semibold text-slate-900">
                  Order Value Distribution (Histogram)
                </h2>
                <div className="mt-4">
                  <VerticalBarChart
                    color="#7c3aed"
                    bars={data.orderValueBuckets.map((b) => ({
                      label: b.label,
                      value: b.count,
                      secondaryValue: b.count,
                      tooltip: `${b.count} order(s) totaling ${formatMoney(b.revenueCents)}`,
                    }))}
                  />
                </div>
              </Card>

              <Card className="p-6">
                <h2 className="text-base font-semibold text-slate-900">
                  Order Status Breakdown ({data.allOrdersCount} total orders)
                </h2>
                <div className="mt-4 space-y-3">
                  {data.orderStatusBreakdown.map((s) => {
                    const pct =
                      data.allOrdersCount > 0
                        ? Math.round((s.count / data.allOrdersCount) * 100)
                        : 0;
                    return (
                      <div key={s.status} className="space-y-1">
                        <div className="flex justify-between text-xs font-medium">
                          <span className="capitalize text-slate-700">{s.status}</span>
                          <span className="text-slate-900">
                            {s.count} ({pct}%) · {formatMoney(s.totalCents)}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-indigo-600"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <Card className="p-6">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-slate-900">Highest Orders (Top 5)</h2>
                  <Badge variant="emerald">Peak Value</Badge>
                </div>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2 pr-3">Order</th>
                        <th className="py-2 pr-3">Customer</th>
                        <th className="py-2 pr-3">Date</th>
                        <th className="py-2 text-right">Net Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.highestOrders.map((o) => (
                        <tr key={o.id} className="hover:bg-slate-50">
                          <td className="py-2.5 pr-3">
                            <Link
                              href={`/orders/${o.id}`}
                              className="font-semibold text-indigo-600 hover:underline"
                            >
                              #{o.orderNumber}
                            </Link>
                          </td>
                          <td className="py-2.5 pr-3">
                            <Link
                              href={`/customers/${o.customerId}`}
                              className="text-slate-800 hover:underline"
                            >
                              {o.customerName}
                            </Link>
                          </td>
                          <td className="py-2.5 pr-3 text-xs text-slate-500">
                            {formatDate(o.wooCreatedAt)}
                          </td>
                          <td className="py-2.5 text-right font-semibold text-emerald-700">
                            {formatMoney(o.netCents, o.currency)}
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
                    Least Orders (Lowest 5)
                  </h2>
                  <Badge variant="amber">Smallest Basket</Badge>
                </div>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2 pr-3">Order</th>
                        <th className="py-2 pr-3">Customer</th>
                        <th className="py-2 pr-3">Date</th>
                        <th className="py-2 text-right">Net Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.leastOrders.map((o) => (
                        <tr key={o.id} className="hover:bg-slate-50">
                          <td className="py-2.5 pr-3">
                            <Link
                              href={`/orders/${o.id}`}
                              className="font-semibold text-indigo-600 hover:underline"
                            >
                              #{o.orderNumber}
                            </Link>
                          </td>
                          <td className="py-2.5 pr-3">
                            <Link
                              href={`/customers/${o.customerId}`}
                              className="text-slate-800 hover:underline"
                            >
                              {o.customerName}
                            </Link>
                          </td>
                          <td className="py-2.5 pr-3 text-xs text-slate-500">
                            {formatDate(o.wooCreatedAt)}
                          </td>
                          <td className="py-2.5 text-right font-semibold text-amber-700">
                            {formatMoney(o.netCents, o.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>

            <Card className="p-6">
              <h2 className="text-base font-semibold text-slate-900">Daily Breakdown Table</h2>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="py-2 pr-4">Date</th>
                      <th className="py-2 pr-4">Orders</th>
                      <th className="py-2 pr-4">Net Revenue</th>
                      <th className="py-2">Avg Order Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.dailyAnalysis.map((d) => (
                      <tr key={d.date}>
                        <td className="py-2 pr-4 font-mono text-xs text-slate-800">{d.date}</td>
                        <td className="py-2 pr-4 text-slate-700">{d.ordersCount}</td>
                        <td className="py-2 pr-4 font-medium text-slate-900">
                          {formatMoney(d.revenueCents)}
                        </td>
                        <td className="py-2 text-slate-600">
                          {formatMoney(d.averageOrderValueCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )}
      </div>
    </AppShell>
  );
}
