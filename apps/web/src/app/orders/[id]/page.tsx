'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { Badge, Button, Card, Input, Select } from '@/components/ui';
import { apiFetch, formatDate, formatMoney } from '@/lib/api';

interface OrderDetail {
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
  items?: Array<{ id: string; sku: string; name: string; quantity: number; totalCents: number }>;
  refunds?: Array<{ id: string; amountCents: number; reason: string; createdAt: string }>;
  shipments?: Array<{
    id: string;
    carrier: string;
    trackingNumber: string;
    trackingUrl: string;
    shippedAt: string;
  }>;
  statusHistory?: Array<{
    id: string;
    fromStatus: string;
    toStatus: string;
    source: string;
    changedAt: string;
  }>;
}

export default function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [nextStatus, setNextStatus] = useState('completed');
  const [carrier, setCarrier] = useState('UPS');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [trackingUrl, setTrackingUrl] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['order-detail', id],
    queryFn: () => apiFetch<OrderDetail>(`/orders/${id}`),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['order-detail', id] });

  const statusMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/orders/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus, pushToWoo: true }),
      }),
    onSuccess: () => {
      setFeedback('Order status updated and pushed to WooCommerce.');
      refresh();
    },
    onError: (err) => setFeedback(err instanceof Error ? err.message : 'Transition failed'),
  });

  const shipmentMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/orders/${id}/shipments`, {
        method: 'POST',
        body: JSON.stringify({
          carrier,
          trackingNumber,
          trackingUrl,
          notifyCustomer: true,
        }),
      }),
    onSuccess: () => {
      setTrackingNumber('');
      setTrackingUrl('');
      setFeedback('Shipment tracking saved, Woo customer note pushed, and automation fired.');
      refresh();
    },
  });

  if (isLoading || !data) {
    return (
      <AppShell title="Order Detail">
        <p className="text-sm text-slate-500">Loading order...</p>
      </AppShell>
    );
  }

  return (
    <AppShell
      title={`Order #${data.orderNumber}`}
      subtitle={`WooCommerce ID ${data.wooOrderId} · Placed ${formatDate(data.wooCreatedAt)}`}
      actions={
        <Link href={`/customers/${data.customerId}`}>
          <Button variant="secondary">View Customer 360</Button>
        </Link>
      }
    >
      <div className="space-y-6">
        {feedback ? (
          <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm text-indigo-800">
            {feedback}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <Card className="p-6">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">Line Items</h2>
                <div className="flex gap-2">
                  <Badge variant="indigo">{data.status}</Badge>
                  <Badge variant={data.wooSyncStatus === 'SYNCED' ? 'emerald' : 'amber'}>
                    Woo: {data.wooSyncStatus}
                  </Badge>
                </div>
              </div>
              <div className="mt-4 divide-y divide-slate-100 text-sm">
                {(data.items ?? []).map((item) => (
                  <div key={item.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <p className="font-medium text-slate-900">{item.name}</p>
                      <p className="text-xs text-slate-500">
                        SKU: {item.sku || '—'} · Qty: {item.quantity}
                      </p>
                    </div>
                    <span className="font-medium text-slate-900">
                      {formatMoney(item.totalCents, data.currency)}
                    </span>
                  </div>
                ))}
              </div>
              <div className="mt-4 flex justify-between border-t border-slate-200 pt-3 text-sm font-bold">
                <span>Total (Refunded: {formatMoney(data.refundedCents, data.currency)})</span>
                <span>{formatMoney(data.totalCents, data.currency)}</span>
              </div>
            </Card>

            {(data.refunds ?? []).length > 0 || data.refundedCents > 0 ? (
              <Card className="p-6">
                <h2 className="text-base font-semibold text-slate-900">Refunds</h2>
                {(data.refunds ?? []).length === 0 ? (
                  <p className="mt-2 text-sm text-slate-600">
                    Total refunded: {formatMoney(data.refundedCents, data.currency)}
                  </p>
                ) : (
                  <ul className="mt-3 space-y-2 text-sm">
                    {data.refunds!.map((rf) => (
                      <li
                        key={rf.id}
                        className="flex items-center justify-between rounded-lg bg-rose-50/70 px-3.5 py-2.5"
                      >
                        <div>
                          <p className="font-medium text-rose-900">
                            {rf.reason || 'WooCommerce Refund'}
                          </p>
                          <p className="text-xs text-rose-600">{formatDate(rf.createdAt)}</p>
                        </div>
                        <span className="font-semibold text-rose-700">
                          -{formatMoney(rf.amountCents, data.currency)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            ) : null}

            <Card className="p-6">
              <h2 className="text-base font-semibold text-slate-900">
                Status & Lifecycle Timeline
              </h2>
              <ul className="mt-4 space-y-3 text-sm">
                {(data.statusHistory ?? []).map((h) => (
                  <li
                    key={h.id}
                    className="flex items-center justify-between rounded-lg bg-slate-50 px-4 py-2.5"
                  >
                    <span>
                      <strong className="text-slate-800">{h.fromStatus}</strong> →{' '}
                      <strong className="text-indigo-700">{h.toStatus}</strong>
                      <span className="ml-2 text-xs text-slate-500">({h.source})</span>
                    </span>
                    <span className="text-xs text-slate-400">{formatDate(h.changedAt)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <div className="space-y-6">
            <Card className="p-5">
              <h2 className="text-sm font-semibold text-slate-900">Update & Push Status to Woo</h2>
              <div className="mt-3 space-y-3">
                <Select value={nextStatus} onChange={(e) => setNextStatus(e.target.value)}>
                  <option value="processing">processing</option>
                  <option value="on-hold">on-hold</option>
                  <option value="completed">completed</option>
                  <option value="cancelled">cancelled</option>
                  <option value="refunded">refunded</option>
                </Select>
                <Button className="w-full" onClick={() => statusMutation.mutate()}>
                  Update & Push to WooCommerce
                </Button>
              </div>
            </Card>

            <Card className="p-5">
              <h2 className="text-sm font-semibold text-slate-900">Add Shipment Tracking</h2>
              <div className="mt-3 space-y-2.5">
                <Input
                  placeholder="Carrier (e.g. UPS, FedEx)"
                  value={carrier}
                  onChange={(e) => setCarrier(e.target.value)}
                />
                <Input
                  placeholder="Tracking Number"
                  value={trackingNumber}
                  onChange={(e) => setTrackingNumber(e.target.value)}
                />
                <Input
                  placeholder="Tracking URL (optional)"
                  value={trackingUrl}
                  onChange={(e) => setTrackingUrl(e.target.value)}
                />
                <Button
                  className="w-full"
                  disabled={!trackingNumber.trim()}
                  onClick={() => shipmentMutation.mutate()}
                >
                  Save Shipment & Notify
                </Button>
              </div>
              {(data.shipments ?? []).length > 0 ? (
                <ul className="mt-4 space-y-2 text-xs">
                  {data.shipments!.map((s) => (
                    <li key={s.id} className="rounded bg-slate-50 p-2.5">
                      <p className="font-semibold text-slate-800">
                        {s.carrier}: {s.trackingNumber}
                      </p>
                      <p className="text-slate-500">{formatDate(s.shippedAt)}</p>
                    </li>
                  ))}
                </ul>
              ) : null}
            </Card>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
