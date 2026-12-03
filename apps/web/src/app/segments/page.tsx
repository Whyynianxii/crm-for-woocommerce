'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import React, { useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { Badge, Button, Card, Input } from '@/components/ui';
import { apiFetch } from '@/lib/api';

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

export default function SegmentsPage() {
  const queryClient = useQueryClient();
  const [nlQuery, setNlQuery] = useState('');
  const [draft, setDraft] = useState<SegmentAgentResponse['segmentDraft'] | null>(null);
  const [previewCount, setPreviewCount] = useState<number | null>(null);

  const { data: segments } = useQuery({
    queryKey: ['segments'],
    queryFn: () => apiFetch<Segment[]>('/segments'),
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

  return (
    <AppShell
      title="Segments & AI Segment Builder"
      subtitle="Rule-based customer segments evaluated via AST Strategy, plus natural-language AI compilation."
    >
      <div className="space-y-6">
        <Card className="p-6">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">
              AI Segment Agent (Natural Language → Validated Rule AST)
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
              <Button onClick={() => saveMutation.mutate()}>Save Segment</Button>
            </div>
          ) : null}
        </Card>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {(segments ?? []).map((seg) => (
            <Card key={seg.id} className="p-5">
              <div className="flex items-center justify-between">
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
            </Card>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
