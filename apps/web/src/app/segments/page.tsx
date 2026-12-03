'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles, Trash2, Users } from 'lucide-react';
import Link from 'next/link';
import React, { useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { Badge, Button, Card, Input, Select } from '@/components/ui';
import { apiFetch, formatMoney } from '@/lib/api';

interface Segment {
  id: string;
  name: string;
  description: string;
  rulesJson: unknown;
  generatedByAi: boolean;
  matchedCount: number;
}

interface SegmentAgentResponse {
  segmentDraft: {
    suggestedName: string;
    description: string;
    rules: {
      combinator: 'AND' | 'OR';
      conditions: Array<{ field: string; operator: string; value: unknown }>;
    };
  };
}

interface SegmentCustomersResponse {
  segment: Segment;
  customers: Array<{
    id: string;
    firstName: string;
    lastName: string;
    email: string | null;
    ltvCents: number;
    ordersCount: number;
    rfmSegment: string;
  }>;
}

export default function SegmentsPage() {
  const queryClient = useQueryClient();
  const [nlQuery, setNlQuery] = useState('');
  const [draft, setDraft] = useState<SegmentAgentResponse['segmentDraft'] | null>(null);
  const [previewCount, setPreviewCount] = useState<number | null>(null);
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);

  // Manual rule builder state
  const [manualName, setManualName] = useState('');
  const [manualField, setManualField] = useState('ltvCents');
  const [manualOperator, setManualOperator] = useState('gte');
  const [manualValue, setManualValue] = useState('10000');

  const { data: segments } = useQuery({
    queryKey: ['segments'],
    queryFn: () => apiFetch<Segment[]>('/segments'),
  });

  const { data: segmentCustomers } = useQuery({
    queryKey: ['segment-customers', selectedSegmentId],
    queryFn: () => apiFetch<SegmentCustomersResponse>(`/segments/${selectedSegmentId}/customers`),
    enabled: Boolean(selectedSegmentId),
  });

  const compileMutation = useMutation({
    mutationFn: (query: string) =>
      apiFetch<SegmentAgentResponse>('/ai/segments/parse', {
        method: 'POST',
        body: JSON.stringify({ query }),
      }),
    onSuccess: async (res) => {
      setDraft(res.segmentDraft);
      const preview = await apiFetch<{ count: number }>('/segments/preview', {
        method: 'POST',
        body: JSON.stringify(res.segmentDraft.rules),
      });
      setPreviewCount(preview.count);
    },
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      apiFetch('/segments', {
        method: 'POST',
        body: JSON.stringify({
          name: draft!.suggestedName,
          description: draft!.description,
          rulesJson: draft!.rules,
          generatedByAi: true,
        }),
      }),
    onSuccess: () => {
      setDraft(null);
      setPreviewCount(null);
      setNlQuery('');
      queryClient.invalidateQueries({ queryKey: ['segments'] });
    },
  });

  const saveManualMutation = useMutation({
    mutationFn: () => {
      const parsedValue: string | number | boolean =
        manualValue === 'true'
          ? true
          : manualValue === 'false'
            ? false
            : Number.isFinite(Number(manualValue)) && manualValue.trim() !== ''
              ? Number(manualValue)
              : manualValue;

      return apiFetch('/segments', {
        method: 'POST',
        body: JSON.stringify({
          name: manualName.trim(),
          description: `${manualField} ${manualOperator} ${manualValue}`,
          rulesJson: {
            combinator: 'AND',
            conditions: [{ field: manualField, operator: manualOperator, value: parsedValue }],
          },
          generatedByAi: false,
        }),
      });
    },
    onSuccess: () => {
      setManualName('');
      queryClient.invalidateQueries({ queryKey: ['segments'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/segments/${id}`, { method: 'DELETE' }),
    onSuccess: (_res, id) => {
      if (selectedSegmentId === id) setSelectedSegmentId(null);
      queryClient.invalidateQueries({ queryKey: ['segments'] });
    },
  });

  return (
    <AppShell
      title="Segments & AI Segment Builder"
      subtitle="Rule-based customer segments evaluated via AST Strategy, plus natural-language AI compilation."
    >
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card className="p-6">
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-indigo-600" />
              <h2 className="text-base font-semibold text-slate-900">
                AI Segment Agent (Natural Language → Rule AST)
              </h2>
            </div>
            <div className="mt-3 flex gap-2">
              <Input
                placeholder='e.g. "VIP customers who spent $100 or more and gave email consent"'
                value={nlQuery}
                onChange={(e) => setNlQuery(e.target.value)}
              />
              <Button
                disabled={nlQuery.trim().length < 3 || compileMutation.isPending}
                onClick={() => compileMutation.mutate(nlQuery)}
              >
                {compileMutation.isPending ? 'Compiling...' : 'Generate Rule'}
              </Button>
            </div>

            {draft ? (
              <div className="mt-4 space-y-3 rounded-lg border border-indigo-200 bg-indigo-50/50 p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{draft.suggestedName}</p>
                    <p className="text-xs text-slate-600">{draft.description}</p>
                  </div>
                  {previewCount !== null ? (
                    <Badge variant="indigo">{previewCount} matching customer(s)</Badge>
                  ) : null}
                </div>
                <pre className="overflow-x-auto rounded bg-slate-900 p-3 text-xs text-slate-100">
                  {JSON.stringify(draft.rules, null, 2)}
                </pre>
                <Button onClick={() => saveMutation.mutate()}>Save AI Segment</Button>
              </div>
            ) : null}
          </Card>

          <Card className="p-6">
            <h2 className="text-base font-semibold text-slate-900">Manual Rule Builder</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Create a rule directly using allowlisted AST fields (`ltvCents`, `ordersCount`,
              `rfmSegment`, `marketingConsent`, `tags`, `daysSinceLastOrder`).
            </p>
            <div className="mt-3 space-y-2.5">
              <Input
                placeholder="Segment Name (e.g. Repeat Buyers)"
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
              />
              <div className="grid grid-cols-3 gap-2">
                <Select value={manualField} onChange={(e) => setManualField(e.target.value)}>
                  <option value="ltvCents">ltvCents</option>
                  <option value="ordersCount">ordersCount</option>
                  <option value="rfmSegment">rfmSegment</option>
                  <option value="marketingConsent">marketingConsent</option>
                  <option value="daysSinceLastOrder">daysSinceLastOrder</option>
                  <option value="tags">tags</option>
                </Select>
                <Select value={manualOperator} onChange={(e) => setManualOperator(e.target.value)}>
                  <option value="gte">gte (&gt;=)</option>
                  <option value="lte">lte (&lt;=)</option>
                  <option value="eq">eq (=)</option>
                  <option value="neq">neq (!=)</option>
                  <option value="contains">contains</option>
                </Select>
                <Input
                  placeholder="Value"
                  value={manualValue}
                  onChange={(e) => setManualValue(e.target.value)}
                />
              </div>
              <Button
                variant="secondary"
                disabled={!manualName.trim()}
                onClick={() => saveManualMutation.mutate()}
              >
                Save Manual Segment
              </Button>
            </div>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {(segments ?? []).map((seg) => (
            <Card key={seg.id} className="p-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-slate-900">{seg.name}</h3>
                <div className="flex items-center gap-2">
                  {seg.generatedByAi ? <Badge variant="indigo">AI</Badge> : null}
                  <Badge variant="emerald">{seg.matchedCount} matched</Badge>
                </div>
              </div>
              <p className="mt-1 text-xs text-slate-500">{seg.description}</p>
              <pre className="mt-3 overflow-x-auto rounded bg-slate-50 p-2.5 text-xs text-slate-700">
                {JSON.stringify(seg.rulesJson, null, 2)}
              </pre>
              <div className="mt-3 flex gap-2">
                <Button variant="secondary" onClick={() => setSelectedSegmentId(seg.id)}>
                  <Users className="h-3.5 w-3.5" />
                  View Matches
                </Button>
                <Button variant="ghost" onClick={() => deleteMutation.mutate(seg.id)}>
                  <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                  Delete
                </Button>
              </div>
            </Card>
          ))}
        </div>

        {segmentCustomers ? (
          <Card className="p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Matching Customers: {segmentCustomers.segment.name} (
                {segmentCustomers.customers.length})
              </h2>
              <Button variant="ghost" onClick={() => setSelectedSegmentId(null)}>
                Close
              </Button>
            </div>
            <div className="mt-4 divide-y divide-slate-100 text-sm">
              {segmentCustomers.customers.map((c) => (
                <div key={c.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <Link
                      href={`/customers/${c.id}`}
                      className="font-semibold text-indigo-600 hover:underline"
                    >
                      {`${c.firstName} ${c.lastName}`.trim() || c.email || 'Guest'}
                    </Link>
                    <p className="text-xs text-slate-500">{c.email ?? 'No email'}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge variant="indigo">{c.rfmSegment}</Badge>
                    <span className="font-medium text-slate-900">{formatMoney(c.ltvCents)}</span>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        ) : null}
      </div>
    </AppShell>
  );
}
