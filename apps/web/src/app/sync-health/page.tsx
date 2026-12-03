'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { Badge, Button, Card, EmptyState } from '@/components/ui';
import { apiFetch, formatDate } from '@/lib/api';

interface SyncStatusResponse {
  cursors: {
    customers: { lastPage: number; lastSyncedAt: string | null; status: string } | null;
    orders: {
      lastPage: number;
      lastSyncedAt: string | null;
      lastReconcileAt: string | null;
      status: string;
    } | null;
  };
  recentWebhooks: Array<{
    id: string;
    deliveryId: string;
    topic: string;
    resourceId: string;
    status: string;
    attempts: number;
    createdAt: string;
  }>;
  openDeadLettersCount: number;
}

interface DlqItem {
  id: string;
  source: string;
  topicOrJob: string;
  errorMessage: string;
  status: string;
  replayCount: number;
  payload: unknown;
  createdAt: string;
}

export default function SyncHealthPage() {
  const queryClient = useQueryClient();
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: status } = useQuery({
    queryKey: ['sync-status'],
    queryFn: () => apiFetch<SyncStatusResponse>('/sync/status'),
  });

  const { data: dlq } = useQuery({
    queryKey: ['sync-dlq'],
    queryFn: () => apiFetch<DlqItem[]>('/sync/dlq'),
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['sync-status'] });
    queryClient.invalidateQueries({ queryKey: ['sync-dlq'] });
  };

  const backfillMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ customersSynced: number; ordersSynced: number }>('/sync/backfill', {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setFeedback(
        `Backfill synced ${res.customersSynced} customer(s) and ${res.ordersSynced} order(s).`,
      );
      refresh();
    },
    onError: (e) => setFeedback(e instanceof Error ? e.message : 'Backfill failed'),
  });

  const reconcileMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ customersUpdated: number; ordersUpdated: number }>('/sync/reconcile', {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setFeedback(
        `Reconciliation updated ${res.customersUpdated} customer(s) and ${res.ordersUpdated} order(s).`,
      );
      refresh();
    },
  });

  const replayMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/sync/dlq/${id}/replay`, { method: 'POST' }),
    onSuccess: () => {
      setFeedback('Dead-letter event replayed.');
      refresh();
    },
  });

  return (
    <AppShell
      title="Sync Health & Dead-Letter Queue"
      subtitle="Monitor WooCommerce backfill cursors, idempotent webhook deliveries, and replay failed events."
      actions={
        <>
          <Button
            variant="secondary"
            disabled={reconcileMutation.isPending}
            onClick={() => reconcileMutation.mutate()}
          >
            Run Reconciliation
          </Button>
          <Button disabled={backfillMutation.isPending} onClick={() => backfillMutation.mutate()}>
            {backfillMutation.isPending ? 'Syncing...' : 'Run Paginated Backfill'}
          </Button>
        </>
      }
    >
      <div className="space-y-6">
        {feedback ? (
          <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm text-indigo-800">
            {feedback}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card className="p-5">
            <p className="text-xs font-semibold uppercase text-slate-500">Customer Cursor</p>
            <p className="mt-2 text-lg font-bold text-slate-900">
              {status?.cursors.customers?.status ?? 'IDLE'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Last Sync: {formatDate(status?.cursors.customers?.lastSyncedAt)}
            </p>
          </Card>
          <Card className="p-5">
            <p className="text-xs font-semibold uppercase text-slate-500">Order Cursor</p>
            <p className="mt-2 text-lg font-bold text-slate-900">
              {status?.cursors.orders?.status ?? 'IDLE'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Last Reconcile: {formatDate(status?.cursors.orders?.lastReconcileAt)}
            </p>
          </Card>
          <Card className="p-5">
            <p className="text-xs font-semibold uppercase text-slate-500">Open Dead-Letters</p>
            <p className="mt-2 text-lg font-bold text-slate-900">
              {status?.openDeadLettersCount ?? 0}
            </p>
            <p className="mt-1 text-xs text-slate-500">Exhausted webhook/sync jobs</p>
          </Card>
        </div>

        <Card className="p-6">
          <h2 className="text-base font-semibold text-slate-900">Dead-Letter Queue (DLQ)</h2>
          {!dlq || dlq.length === 0 ? (
            <div className="mt-3">
              <EmptyState
                title="Zero failed events"
                description="All webhooks and sync jobs succeeded."
              />
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {dlq.map((item) => (
                <div key={item.id} className="rounded-lg border border-slate-200 p-4 text-sm">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-semibold text-slate-900">{item.topicOrJob}</p>
                      <p className="text-xs text-rose-600">{item.errorMessage}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={item.status === 'OPEN' ? 'rose' : 'emerald'}>
                        {item.status} (replays: {item.replayCount})
                      </Badge>
                      <Button variant="secondary" onClick={() => replayMutation.mutate(item.id)}>
                        Replay
                      </Button>
                    </div>
                  </div>
                  <pre className="mt-2 overflow-x-auto rounded bg-slate-50 p-2 text-xs text-slate-700">
                    {JSON.stringify(item.payload, null, 2)}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-6">
          <h2 className="text-base font-semibold text-slate-900">Recent Webhook Inbox</h2>
          {!status || status.recentWebhooks.length === 0 ? (
            <div className="mt-3">
              <EmptyState
                title="No webhooks received yet"
                description="Signed WooCommerce webhooks delivered to /api/v1/webhooks/woocommerce appear here."
              />
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">Delivery ID</th>
                    <th className="py-2 pr-4">Topic</th>
                    <th className="py-2 pr-4">Resource</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2">Received</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {status.recentWebhooks.map((w) => (
                    <tr key={w.id}>
                      <td className="py-2.5 pr-4 font-mono text-xs text-slate-700">
                        {w.deliveryId}
                      </td>
                      <td className="py-2.5 pr-4 text-slate-800">{w.topic}</td>
                      <td className="py-2.5 pr-4 text-slate-600">{w.resourceId}</td>
                      <td className="py-2.5 pr-4">
                        <Badge variant={w.status === 'PROCESSED' ? 'emerald' : 'amber'}>
                          {w.status}
                        </Badge>
                      </td>
                      <td className="py-2.5 text-xs text-slate-500">{formatDate(w.createdAt)}</td>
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
