'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Check, Download, Send, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { Badge, Button, Card, EmptyState, Input, StatCard } from '@/components/ui';
import { apiFetch, formatDate, formatMoney } from '@/lib/api';

interface Customer360Response {
  customer: {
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
    unsubscribedAt: string | null;
    anonymizedAt: string | null;
  };
  orders: Array<{
    id: string;
    orderNumber: string;
    status: string;
    totalCents: number;
    currency: string;
    wooCreatedAt: string;
  }>;
  tags: Array<{ id: string; name: string }>;
  notes: Array<{ id: string; authorName?: string; body: string; createdAt: string }>;
  customFields: Array<{ definition: { key: string; label: string }; value: unknown }>;
  communications: Array<{
    id: string;
    subject: string;
    bodyHtml: string;
    status: string;
    sentAt: string | null;
    createdAt: string;
  }>;
  consentHistory: Array<{
    id: string;
    channel: string;
    consented: boolean;
    source: string;
    createdAt: string;
  }>;
}

interface InsightResponse {
  insight: {
    summary: string;
    riskLevel: string;
    nextBestAction: string;
    talkingPoints: string[];
  };
}

interface OutreachResponse {
  draft: {
    id: string;
    subject: string;
    bodyHtml: string;
    status: string;
  };
  rationale: string;
}

export default function Customer360Page() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [noteBody, setNoteBody] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [fieldKey, setFieldKey] = useState('vip_tier');
  const [fieldVal, setFieldVal] = useState('');
  const [insight, setInsight] = useState<InsightResponse['insight'] | null>(null);
  const [draft, setDraft] = useState<OutreachResponse['draft'] | null>(null);
  const [draftRationale, setDraftRationale] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['customer-360', id],
    queryFn: () => apiFetch<Customer360Response>(`/customers/${id}`),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['customer-360', id] });

  const addNoteMutation = useMutation({
    mutationFn: (body: string) =>
      apiFetch(`/customers/${id}/notes`, { method: 'POST', body: JSON.stringify({ body }) }),
    onSuccess: () => {
      setNoteBody('');
      refresh();
    },
  });

  const updateCustomerMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch(`/customers/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
    onSuccess: () => {
      setTagInput('');
      setFieldVal('');
      refresh();
    },
  });

  const consentMutation = useMutation({
    mutationFn: (marketingConsent: boolean) =>
      apiFetch(`/customers/${id}/consent`, {
        method: 'POST',
        body: JSON.stringify({ marketingConsent, source: 'crm_360' }),
      }),
    onSuccess: refresh,
  });

  const insightMutation = useMutation({
    mutationFn: () => apiFetch<InsightResponse>(`/ai/customers/${id}/insights`, { method: 'POST' }),
    onSuccess: (res) => setInsight(res.insight),
  });

  const outreachMutation = useMutation({
    mutationFn: () =>
      apiFetch<OutreachResponse>(`/ai/customers/${id}/outreach-draft`, {
        method: 'POST',
        body: JSON.stringify({ goal: 'Personalized follow-up' }),
      }),
    onSuccess: (res) => {
      setDraft(res.draft);
      setDraftRationale(res.rationale);
      refresh();
    },
  });

  const approveSendMutation = useMutation({
    mutationFn: () =>
      apiFetch('/communications/send', {
        method: 'POST',
        body: JSON.stringify({
          customerId: id,
          draftId: draft?.id,
          subject: draft?.subject,
          bodyHtml: draft?.bodyHtml,
        }),
      }),
    onSuccess: () => {
      setDraft(null);
      setStatusMessage('Approved outreach email sent and logged.');
      refresh();
    },
  });

  const gdprDeleteMutation = useMutation({
    mutationFn: () => apiFetch(`/customers/${id}/gdpr-delete`, { method: 'POST' }),
    onSuccess: () => {
      setStatusMessage('Customer PII anonymized via GDPR delete.');
      refresh();
    },
  });

  if (isLoading || !data) {
    return (
      <AppShell title="Customer 360">
        <p className="text-sm text-slate-500">Loading Customer 360 profile...</p>
      </AppShell>
    );
  }

  const { customer } = data;
  const fullName = `${customer.firstName} ${customer.lastName}`.trim() || customer.email || 'Guest';

  const unifiedTimeline = [
    ...data.orders.map((o) => ({
      id: `order-${o.id}`,
      type: 'Order',
      title: `Order #${o.orderNumber} (${o.status})`,
      detail: formatMoney(o.totalCents, o.currency),
      occurredAt: o.wooCreatedAt,
      href: `/orders/${o.id}`,
    })),
    ...data.communications.map((c) => ({
      id: `comm-${c.id}`,
      type: 'Email',
      title: `${c.subject} (${c.status})`,
      detail: 'Outbound email communication',
      occurredAt: c.sentAt ?? c.createdAt,
      href: undefined,
    })),
    ...data.notes.map((n) => ({
      id: `note-${n.id}`,
      type: 'Note',
      title: n.body,
      detail: `By ${n.authorName ?? 'CRM Agent'}`,
      occurredAt: n.createdAt,
      href: undefined,
    })),
    ...(data.consentHistory ?? []).map((ch) => ({
      id: `consent-${ch.id}`,
      type: 'Consent',
      title: ch.consented ? 'Opted into marketing' : 'Opted out of marketing',
      detail: `Source: ${ch.source}`,
      occurredAt: ch.createdAt,
      href: undefined,
    })),
  ].sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());

  return (
    <AppShell
      title={fullName}
      subtitle={`${customer.email ?? 'No email'} · ${customer.phone || 'No phone'}`}
      actions={
        <>
          <a
            href={`/api/proxy/api/v1/customers/${id}/gdpr-export`}
            target="_blank"
            rel="noreferrer"
          >
            <Button variant="secondary">
              <Download className="h-4 w-4" />
              GDPR Export
            </Button>
          </a>
          <Button
            variant="danger"
            disabled={Boolean(customer.anonymizedAt)}
            onClick={() => gdprDeleteMutation.mutate()}
          >
            <ShieldAlert className="h-4 w-4" />
            GDPR Anonymize
          </Button>
        </>
      }
    >
      <div className="space-y-6">
        {statusMessage ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
            {statusMessage}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Lifetime Value" value={formatMoney(customer.ltvCents)} />
          <StatCard label="Qualifying Orders" value={String(customer.ordersCount)} />
          <StatCard
            label="RFM Score (R-F-M)"
            value={`${customer.rfmRecency}-${customer.rfmFrequency}-${customer.rfmMonetary}`}
            hint={customer.rfmSegment.replace(/_/g, ' ')}
          />
          <Card className="flex flex-col justify-between p-5">
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
              Marketing Consent
            </p>
            <div className="mt-2 flex items-center justify-between">
              <Badge variant={customer.marketingConsent ? 'emerald' : 'amber'}>
                {customer.marketingConsent ? 'Opted In' : 'Opted Out'}
              </Badge>
              <Button
                variant="secondary"
                disabled={Boolean(customer.anonymizedAt)}
                onClick={() => consentMutation.mutate(!customer.marketingConsent)}
              >
                Toggle
              </Button>
            </div>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Left 2 columns: AI Agents + Orders + Communication Log */}
          <div className="space-y-6 lg:col-span-2">
            <Card className="p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Bot className="h-5 w-5 text-indigo-600" />
                  <h2 className="text-base font-semibold text-slate-900">
                    Agentic AI Assistant (Tool-Use + HITL)
                  </h2>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    disabled={Boolean(customer.anonymizedAt) || insightMutation.isPending}
                    onClick={() => insightMutation.mutate()}
                  >
                    {insightMutation.isPending ? 'Analyzing...' : 'Run Insight Agent'}
                  </Button>
                  <Button
                    disabled={
                      Boolean(customer.anonymizedAt) ||
                      !customer.marketingConsent ||
                      outreachMutation.isPending
                    }
                    onClick={() => outreachMutation.mutate()}
                  >
                    {outreachMutation.isPending ? 'Drafting...' : 'Draft Outreach Email'}
                  </Button>
                </div>
              </div>

              {insight ? (
                <div className="mt-4 rounded-lg border border-indigo-100 bg-indigo-50/50 p-4 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-indigo-950">Customer Insight</span>
                    <Badge
                      variant={
                        insight.riskLevel === 'high'
                          ? 'rose'
                          : insight.riskLevel === 'medium'
                            ? 'amber'
                            : 'emerald'
                      }
                    >
                      Churn risk: {insight.riskLevel}
                    </Badge>
                  </div>
                  <p className="mt-2 text-slate-700">{insight.summary}</p>
                  <p className="mt-2 font-medium text-indigo-800">
                    Next Best Action: {insight.nextBestAction}
                  </p>
                  <ul className="mt-2 list-disc pl-5 text-xs text-slate-600">
                    {insight.talkingPoints.map((tp) => (
                      <li key={tp}>{tp}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {draft ? (
                <div className="mt-4 space-y-3 rounded-lg border border-amber-200 bg-amber-50/40 p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-slate-900">
                      AI Outreach Draft (Human Approval Required)
                    </span>
                    <Badge variant="amber">DRAFT</Badge>
                  </div>
                  {draftRationale ? (
                    <p className="text-xs text-slate-600">{draftRationale}</p>
                  ) : null}
                  <Input
                    aria-label="Draft Subject"
                    value={draft.subject}
                    onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
                  />
                  <textarea
                    aria-label="Draft HTML Body"
                    className="h-28 w-full rounded-lg border border-slate-300 bg-white p-3 font-mono text-xs"
                    value={draft.bodyHtml}
                    onChange={(e) => setDraft({ ...draft, bodyHtml: e.target.value })}
                  />
                  <div className="flex gap-2">
                    <Button
                      onClick={() => approveSendMutation.mutate()}
                      disabled={approveSendMutation.isPending}
                    >
                      <Check className="h-4 w-4" />
                      Approve & Send Email
                    </Button>
                    <Button variant="ghost" onClick={() => setDraft(null)}>
                      Dismiss
                    </Button>
                  </div>
                </div>
              ) : null}
            </Card>

            <Card className="p-6">
              <h2 className="text-base font-semibold text-slate-900">Orders</h2>
              {data.orders.length === 0 ? (
                <div className="mt-3">
                  <EmptyState
                    title="No orders"
                    description="No orders synced for this customer yet."
                  />
                </div>
              ) : (
                <div className="mt-3 divide-y divide-slate-100">
                  {data.orders.map((o) => (
                    <div key={o.id} className="flex items-center justify-between py-3 text-sm">
                      <div>
                        <Link
                          href={`/orders/${o.id}`}
                          className="font-semibold text-indigo-600 hover:underline"
                        >
                          Order #{o.orderNumber}
                        </Link>
                        <p className="text-xs text-slate-500">{formatDate(o.wooCreatedAt)}</p>
                      </div>
                      <div className="flex items-center gap-3">
                        <Badge variant="neutral">{o.status}</Badge>
                        <span className="font-semibold text-slate-900">
                          {formatMoney(o.totalCents, o.currency)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-6">
              <h2 className="text-base font-semibold text-slate-900">
                Unified Customer Timeline ({unifiedTimeline.length})
              </h2>
              {unifiedTimeline.length === 0 ? (
                <div className="mt-3">
                  <EmptyState
                    title="No timeline activity"
                    description="Orders, emails, notes, and consent changes appear chronologically here."
                  />
                </div>
              ) : (
                <ul className="mt-4 space-y-2.5">
                  {unifiedTimeline.map((ev) => (
                    <li
                      key={ev.id}
                      className="flex items-start justify-between gap-3 rounded-lg bg-slate-50 px-3.5 py-2.5 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Badge
                            variant={
                              ev.type === 'Order'
                                ? 'indigo'
                                : ev.type === 'Email'
                                  ? 'emerald'
                                  : ev.type === 'Consent'
                                    ? 'amber'
                                    : 'neutral'
                            }
                          >
                            {ev.type}
                          </Badge>
                          {ev.href ? (
                            <Link
                              href={ev.href}
                              className="truncate font-medium text-indigo-600 hover:underline"
                            >
                              {ev.title}
                            </Link>
                          ) : (
                            <span className="truncate font-medium text-slate-800">{ev.title}</span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">{ev.detail}</p>
                      </div>
                      <span className="shrink-0 text-xs text-slate-400">
                        {formatDate(ev.occurredAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card className="p-6">
              <h2 className="text-base font-semibold text-slate-900">Communication Log</h2>
              {data.communications.length === 0 ? (
                <div className="mt-3">
                  <EmptyState
                    title="No emails logged"
                    description="Automation emails and approved outreach appear here."
                  />
                </div>
              ) : (
                <div className="mt-4 space-y-4">
                  {data.communications.map((c) => (
                    <div key={c.id} className="rounded-lg border border-slate-200 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-slate-900">{c.subject}</p>
                        <Badge variant={c.status === 'SENT' ? 'emerald' : 'amber'}>
                          {c.status}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        {formatDate(c.sentAt ?? c.createdAt)}
                      </p>
                      <iframe
                        title={`Email preview ${c.id}`}
                        sandbox=""
                        srcDoc={c.bodyHtml}
                        className="mt-3 h-28 w-full rounded border border-slate-100 bg-slate-50"
                      />
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {/* Right column: Tags, Custom Fields, Internal Notes */}
          <div className="space-y-6">
            <Card className="p-5">
              <h2 className="text-sm font-semibold text-slate-900">Tags</h2>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {data.tags.map((t) => (
                  <Badge key={t.id} variant="indigo">
                    <span>{t.name}</span>
                    <button
                      type="button"
                      aria-label={`Remove tag ${t.name}`}
                      className="ml-1.5 text-indigo-500 hover:text-indigo-900"
                      onClick={() =>
                        updateCustomerMutation.mutate({
                          tags: data.tags.filter((x) => x.id !== t.id).map((x) => x.name),
                        })
                      }
                    >
                      ×
                    </button>
                  </Badge>
                ))}
              </div>
              <div className="mt-3 flex gap-2">
                <Input
                  placeholder="Add tag (e.g. vip)"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                />
                <Button
                  variant="secondary"
                  disabled={!tagInput.trim()}
                  onClick={() =>
                    updateCustomerMutation.mutate({
                      tags: [...data.tags.map((t) => t.name), tagInput.trim()],
                    })
                  }
                >
                  Add
                </Button>
              </div>
            </Card>

            <Card className="p-5">
              <h2 className="text-sm font-semibold text-slate-900">Custom Fields</h2>
              <ul className="mt-3 space-y-1.5 text-sm">
                {data.customFields.map((cf) => (
                  <li key={cf.definition.key} className="flex justify-between">
                    <span className="text-slate-500">{cf.definition.label}</span>
                    <span className="font-medium text-slate-900">{String(cf.value)}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 space-y-2">
                <Input
                  placeholder="Field key"
                  value={fieldKey}
                  onChange={(e) => setFieldKey(e.target.value)}
                />
                <div className="flex gap-2">
                  <Input
                    placeholder="Value"
                    value={fieldVal}
                    onChange={(e) => setFieldVal(e.target.value)}
                  />
                  <Button
                    variant="secondary"
                    disabled={!fieldKey.trim() || !fieldVal.trim()}
                    onClick={() =>
                      updateCustomerMutation.mutate({
                        customFields: { [fieldKey.trim()]: fieldVal.trim() },
                      })
                    }
                  >
                    Save
                  </Button>
                </div>
              </div>
            </Card>

            <Card className="p-5">
              <h2 className="text-sm font-semibold text-slate-900">Internal Notes</h2>
              <div className="mt-3 flex gap-2">
                <Input
                  placeholder="Add CRM note..."
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                />
                <Button
                  disabled={!noteBody.trim()}
                  onClick={() => addNoteMutation.mutate(noteBody)}
                >
                  <Send className="h-3.5 w-3.5" />
                </Button>
              </div>
              <ul className="mt-4 space-y-2.5">
                {data.notes.map((n) => (
                  <li key={n.id} className="rounded-lg bg-slate-50 p-3 text-xs">
                    <p className="text-slate-800">{n.body}</p>
                    <p className="mt-1 text-slate-400">
                      {n.authorName ?? 'Agent'} · {formatDate(n.createdAt)}
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
