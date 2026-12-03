'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import React, { useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { Badge, Card, EmptyState, Input, Select } from '@/components/ui';
import { apiFetch, formatDate, formatMoney } from '@/lib/api';

interface OrderItem {
  id: string;
  orderNumber: string;
  wooOrderId: number;
  customerId: string;
  status: string;
  wooSyncStatus: string;
  currency: string;
  totalCents: number;
  refundedCents: number;
  wooCreatedAt: string;
}

export default function OrdersPage() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['orders', search, status],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search) params.set('search', search);
      if (status) params.set('status', status);
      return apiFetch<{ items: OrderItem[]; total: number }>(`/orders?${params.toString()}`);
    },
  });

  return (
    <AppShell
      title="Orders"
      subtitle="Track WooCommerce orders, refunds, shipments, and outbound sync state."
    >
      <div className="space-y-4">
        <Card className="p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Input
              aria-label="Search orders"
              placeholder="Search order # or status..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select
              aria-label="Filter by order status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="processing">Processing</option>
              <option value="on-hold">On Hold</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
              <option value="refunded">Refunded</option>
              <option value="failed">Failed</option>
              <option value="deleted">Deleted</option>
            </Select>
            <div className="flex items-center justify-end text-xs text-slate-500">
              {data ? `${data.total} order(s)` : ''}
            </div>
          </div>
        </Card>

        <Card className="overflow-hidden">
          {isLoading ? (
            <p className="p-6 text-sm text-slate-500">Loading orders...</p>
          ) : !data || data.items.length === 0 ? (
            <div className="p-6">
              <EmptyState title="No orders found" description="Try clearing your search filters." />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Order</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3">Woo Sync</th>
                    <th className="px-5 py-3">Total</th>
                    <th className="px-5 py-3">Refunded</th>
                    <th className="px-5 py-3">Placed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((o) => (
                    <tr key={o.id} className="hover:bg-slate-50">
                      <td className="px-5 py-3.5">
                        <Link
                          href={`/orders/${o.id}`}
                          className="font-semibold text-indigo-600 hover:underline"
                        >
                          #{o.orderNumber}
                        </Link>
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge
                          variant={
                            o.status === 'completed'
                              ? 'emerald'
                              : o.status === 'refunded' || o.status === 'cancelled'
                                ? 'rose'
                                : 'indigo'
                          }
                        >
                          {o.status}
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge variant={o.wooSyncStatus === 'SYNCED' ? 'emerald' : 'amber'}>
                          {o.wooSyncStatus}
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5 font-medium text-slate-900">
                        {formatMoney(o.totalCents, o.currency)}
                      </td>
                      <td className="px-5 py-3.5 text-slate-600">
                        {formatMoney(o.refundedCents, o.currency)}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-slate-500">
                        {formatDate(o.wooCreatedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </AppShell>
  );
}
