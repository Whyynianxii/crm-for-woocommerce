'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import React, { useEffect, useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { Badge, Button, Card, EmptyState, Input, Select } from '@/components/ui';
import { apiFetch, formatMoney } from '@/lib/api';

interface Customer {
  id: string;
  email: string | null;
  firstName: string;
  lastName: string;
  phone: string;
  ltvCents: number;
  ordersCount: number;
  rfmRecency: number;
  rfmFrequency: number;
  rfmMonetary: number;
  rfmSegment: string;
  marketingConsent: boolean;
  anonymizedAt: string | null;
}

interface DuplicateCandidate {
  reason: string;
  primary: Customer;
  secondary: Customer;
}

export default function CustomersPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [rfmSegment, setRfmSegment] = useState('');

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('search');
    if (q) setSearch(q);
  }, []);
  const [csvText, setCsvText] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['customers', search, rfmSegment],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search) params.set('search', search);
      if (rfmSegment) params.set('rfmSegment', rfmSegment);
      return apiFetch<{ items: Customer[]; total: number }>(`/customers?${params.toString()}`);
    },
  });

  const { data: duplicates } = useQuery({
    queryKey: ['customer-duplicates'],
    queryFn: () => apiFetch<DuplicateCandidate[]>('/customers/duplicates'),
    enabled: showDuplicates,
  });

  const importMutation = useMutation({
    mutationFn: (csv: string) =>
      apiFetch<{ imported: number; errors: Array<{ row: number; error: string }> }>(
        '/customers/import',
        { method: 'POST', body: JSON.stringify({ csv }) },
      ),
    onSuccess: (res) => {
      setFeedback(`Imported ${res.imported} customer(s) (${res.errors.length} error(s)).`);
      setShowImport(false);
      queryClient.invalidateQueries({ queryKey: ['customers'] });
    },
  });

  const mergeMutation = useMutation({
    mutationFn: (pair: { primaryCustomerId: string; secondaryCustomerId: string }) =>
      apiFetch('/customers/merge', { method: 'POST', body: JSON.stringify(pair) }),
    onSuccess: () => {
      setFeedback('Merged duplicate customer into primary profile.');
      queryClient.invalidateQueries({ queryKey: ['customers'] });
      queryClient.invalidateQueries({ queryKey: ['customer-duplicates'] });
    },
  });

  return (
    <AppShell
      title="Customers"
      subtitle="Searchable WooCommerce customer directory with RFM scores, CSV tools, and duplicate merging."
      actions={
        <>
          <Button variant="secondary" onClick={() => setShowDuplicates((v) => !v)}>
            Duplicates
          </Button>
          <Button variant="secondary" onClick={() => setShowImport((v) => !v)}>
            Import CSV
          </Button>
          <a href="/api/proxy/api/v1/customers/export">
            <Button variant="secondary">Export CSV</Button>
          </a>
        </>
      }
    >
      <div className="space-y-4">
        {feedback ? (
          <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm text-indigo-800">
            {feedback}
          </div>
        ) : null}

        {showImport ? (
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-900">
              Import Customers via CSV (Admin)
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Columns: `email,firstName,lastName,phone,tags`
            </p>
            <textarea
              className="mt-3 h-28 w-full rounded-lg border border-slate-300 p-3 font-mono text-xs"
              placeholder="email,firstName,lastName,tags&#10;jane@example.com,Jane,Doe,vip"
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
            />
            <div className="mt-3 flex gap-2">
              <Button onClick={() => importMutation.mutate(csvText)} disabled={!csvText.trim()}>
                Run Import
              </Button>
              <Button variant="ghost" onClick={() => setShowImport(false)}>
                Cancel
              </Button>
            </div>
          </Card>
        ) : null}

        {showDuplicates ? (
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-900">Duplicate Candidates</h2>
            {!duplicates || duplicates.length === 0 ? (
              <p className="mt-2 text-xs text-slate-500">No duplicate candidates detected.</p>
            ) : (
              <div className="mt-3 space-y-2">
                {duplicates.map((d) => (
                  <div
                    key={`${d.primary.id}-${d.secondary.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 text-sm"
                  >
                    <div>
                      <p className="font-medium text-slate-900">
                        {d.primary.email ?? d.primary.id} ⇄ {d.secondary.email ?? d.secondary.id}
                      </p>
                      <p className="text-xs text-slate-500">{d.reason}</p>
                    </div>
                    <Button
                      onClick={() =>
                        mergeMutation.mutate({
                          primaryCustomerId: d.primary.id,
                          secondaryCustomerId: d.secondary.id,
                        })
                      }
                    >
                      Merge into Primary
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        ) : null}

        <Card className="p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Input
              aria-label="Search customers"
              placeholder="Search name, email, or phone..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select
              aria-label="Filter by RFM segment"
              value={rfmSegment}
              onChange={(e) => setRfmSegment(e.target.value)}
            >
              <option value="">All RFM Segments</option>
              <option value="champions">Champions</option>
              <option value="loyal">Loyal</option>
              <option value="potential_loyalist">Potential Loyalist</option>
              <option value="new_customers">New Customers</option>
              <option value="at_risk">At Risk</option>
              <option value="hibernating">Hibernating</option>
              <option value="prospect">Prospect</option>
            </Select>
            <div className="flex items-center justify-end text-xs text-slate-500">
              {data ? `${data.total} customer(s)` : ''}
            </div>
          </div>
        </Card>

        <Card className="overflow-hidden">
          {isLoading ? (
            <p className="p-6 text-sm text-slate-500">Loading customers...</p>
          ) : !data || data.items.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No matching customers"
                description="Adjust your search filter or run a WooCommerce backfill from Sync Health."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Customer</th>
                    <th className="px-5 py-3">RFM Tier</th>
                    <th className="px-5 py-3">R/F/M</th>
                    <th className="px-5 py-3">Orders</th>
                    <th className="px-5 py-3">LTV</th>
                    <th className="px-5 py-3">Consent</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="px-5 py-3.5">
                        <Link
                          href={`/customers/${c.id}`}
                          className="font-semibold text-indigo-600 hover:underline"
                        >
                          {c.firstName || c.lastName
                            ? `${c.firstName} ${c.lastName}`.trim()
                            : (c.email ?? 'Guest')}
                        </Link>
                        <p className="text-xs text-slate-500">{c.email ?? 'No email'}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge variant="indigo">{c.rfmSegment.replace(/_/g, ' ')}</Badge>
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs text-slate-600">
                        {c.rfmRecency}-{c.rfmFrequency}-{c.rfmMonetary}
                      </td>
                      <td className="px-5 py-3.5 text-slate-700">{c.ordersCount}</td>
                      <td className="px-5 py-3.5 font-medium text-slate-900">
                        {formatMoney(c.ltvCents)}
                      </td>
                      <td className="px-5 py-3.5">
                        {c.anonymizedAt ? (
                          <Badge variant="rose">Anonymized</Badge>
                        ) : c.marketingConsent ? (
                          <Badge variant="emerald">Subscribed</Badge>
                        ) : (
                          <Badge variant="amber">Opted Out</Badge>
                        )}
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
