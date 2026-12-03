'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import { AppShell } from '@/components/app-shell';
import { Badge, Button, Card, Input, Select } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface Template {
  id: string;
  name: string;
  subject: string;
  bodyHtml: string;
}

interface AutomationRule {
  id: string;
  name: string;
  triggerEvent: string;
  delayMinutes: number;
  templateId: string;
  isActive: boolean;
}

export default function WorkflowsPage() {
  const queryClient = useQueryClient();
  const [editingTplId, setEditingTplId] = useState<string | null>(null);
  const [tplName, setTplName] = useState('');
  const [tplSubject, setTplSubject] = useState('');
  const [tplBody, setTplBody] = useState(
    '<p>Hi {{customer.firstName}}, thank you for shopping with us!</p><p><a href="{{unsubscribeUrl}}">Unsubscribe</a></p>',
  );
  const [ruleName, setRuleName] = useState('');
  const [ruleTrigger, setRuleTrigger] = useState('order.completed');
  const [ruleDelay, setRuleDelay] = useState('0');
  const [ruleTemplateId, setRuleTemplateId] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: templates } = useQuery({
    queryKey: ['templates'],
    queryFn: () => apiFetch<Template[]>('/templates'),
  });

  const { data: rules } = useQuery({
    queryKey: ['automations'],
    queryFn: () => apiFetch<AutomationRule[]>('/automations'),
  });

  const saveTemplateMutation = useMutation({
    mutationFn: () =>
      editingTplId
        ? apiFetch(`/templates/${editingTplId}`, {
            method: 'PATCH',
            body: JSON.stringify({
              name: tplName,
              channel: 'email',
              subject: tplSubject,
              bodyHtml: tplBody,
            }),
          })
        : apiFetch('/templates', {
            method: 'POST',
            body: JSON.stringify({
              name: tplName,
              channel: 'email',
              subject: tplSubject,
              bodyHtml: tplBody,
            }),
          }),
    onSuccess: () => {
      setFeedback(editingTplId ? 'Template updated.' : 'Template created.');
      setEditingTplId(null);
      setTplName('');
      setTplSubject('');
      queryClient.invalidateQueries({ queryKey: ['templates'] });
    },
    onError: (e) => setFeedback(e instanceof Error ? e.message : 'Failed to save template'),
  });

  const toggleRuleMutation = useMutation({
    mutationFn: (r: AutomationRule) =>
      apiFetch(`/automations/${r.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !r.isActive }),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['automations'] }),
  });

  const createRuleMutation = useMutation({
    mutationFn: () =>
      apiFetch('/automations', {
        method: 'POST',
        body: JSON.stringify({
          name: ruleName,
          triggerEvent: ruleTrigger,
          delayMinutes: Number(ruleDelay) || 0,
          templateId: ruleTemplateId || templates?.[0]?.id,
          isActive: true,
        }),
      }),
    onSuccess: () => {
      setRuleName('');
      setFeedback('Automation rule created.');
      queryClient.invalidateQueries({ queryKey: ['automations'] });
    },
  });

  const winbackMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ evaluated: number; enrolled: number }>('/automations/run-winback', {
        method: 'POST',
      }),
    onSuccess: (res) =>
      setFeedback(
        `60-day win-back sweep evaluated ${res.evaluated} buyer(s) and enrolled ${res.enrolled} automation run(s).`,
      ),
    onError: (e) => setFeedback(e instanceof Error ? e.message : 'Win-back sweep failed'),
  });

  function startEditTemplate(t: Template) {
    setEditingTplId(t.id);
    setTplName(t.name);
    setTplSubject(t.subject);
    setTplBody(t.bodyHtml);
  }

  return (
    <AppShell
      title="Communication Workflows & Templates"
      subtitle="Event-driven Observer automations (Mailpit SMTP locally) and variable-interpolated templates."
      actions={
        <Button
          variant="secondary"
          disabled={winbackMutation.isPending}
          onClick={() => winbackMutation.mutate()}
        >
          {winbackMutation.isPending ? 'Sweeping...' : 'Run 60-Day Win-Back Sweep'}
        </Button>
      }
    >
      <div className="space-y-6">
        {feedback ? (
          <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm text-indigo-800">
            {feedback}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card className="p-6">
            <h2 className="text-base font-semibold text-slate-900">Automation Rules</h2>
            <div className="mt-4 space-y-3">
              {(rules ?? []).map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between rounded-lg border border-slate-200 p-3.5 text-sm"
                >
                  <div>
                    <p className="font-semibold text-slate-900">{r.name}</p>
                    <p className="text-xs text-slate-500">
                      Trigger: <code>{r.triggerEvent}</code> · Delay: {r.delayMinutes}m
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={r.isActive ? 'emerald' : 'neutral'}>
                      {r.isActive ? 'Active' : 'Paused'}
                    </Badge>
                    <Button variant="secondary" onClick={() => toggleRuleMutation.mutate(r)}>
                      {r.isActive ? 'Pause' : 'Enable'}
                    </Button>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-6 border-t border-slate-200 pt-4">
              <h3 className="text-sm font-semibold text-slate-900">Add Automation Rule</h3>
              <div className="mt-3 space-y-2.5">
                <Input
                  placeholder="Rule Name"
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                />
                <div className="grid grid-cols-2 gap-2">
                  <Select value={ruleTrigger} onChange={(e) => setRuleTrigger(e.target.value)}>
                    <option value="order.created">order.created</option>
                    <option value="order.completed">order.completed</option>
                    <option value="order.shipped">order.shipped</option>
                    <option value="customer.inactive_60d">customer.inactive_60d</option>
                  </Select>
                  <Input
                    type="number"
                    placeholder="Delay (minutes)"
                    value={ruleDelay}
                    onChange={(e) => setRuleDelay(e.target.value)}
                  />
                </div>
                <Select
                  value={ruleTemplateId || templates?.[0]?.id || ''}
                  onChange={(e) => setRuleTemplateId(e.target.value)}
                >
                  {(templates ?? []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
                <Button
                  disabled={!ruleName.trim() || !(ruleTemplateId || templates?.[0]?.id)}
                  onClick={() => createRuleMutation.mutate()}
                >
                  Create Rule
                </Button>
              </div>
            </div>
          </Card>

          <Card className="p-6">
            <h2 className="text-base font-semibold text-slate-900">Email Templates</h2>
            <p className="mt-1 text-xs text-slate-500">
              Variables: <code>{'{{customer.firstName}}'}</code>,{' '}
              <code>{'{{order.orderNumber}}'}</code>, <code>{'{{shipment.trackingNumber}}'}</code>,{' '}
              <code>{'{{unsubscribeUrl}}'}</code>
            </p>
            <div className="mt-4 space-y-2.5">
              {(templates ?? []).map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 p-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">{t.name}</p>
                    <p className="truncate text-xs text-slate-600">Subject: {t.subject}</p>
                  </div>
                  <Button variant="secondary" onClick={() => startEditTemplate(t)}>
                    Edit
                  </Button>
                </div>
              ))}
            </div>

            <div className="mt-6 border-t border-slate-200 pt-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  {editingTplId ? 'Edit Template' : 'New Template'}
                </h3>
                {editingTplId ? (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setEditingTplId(null);
                      setTplName('');
                      setTplSubject('');
                    }}
                  >
                    Cancel Edit
                  </Button>
                ) : null}
              </div>
              <div className="mt-3 space-y-2.5">
                <Input
                  placeholder="Template Name"
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                />
                <Input
                  placeholder="Subject Line"
                  value={tplSubject}
                  onChange={(e) => setTplSubject(e.target.value)}
                />
                <textarea
                  className="h-28 w-full rounded-lg border border-slate-300 p-3 font-mono text-xs"
                  value={tplBody}
                  onChange={(e) => setTplBody(e.target.value)}
                />
                <Button
                  disabled={!tplName.trim() || !tplSubject.trim()}
                  onClick={() => saveTemplateMutation.mutate()}
                >
                  {editingTplId ? 'Update Template' : 'Save Template'}
                </Button>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </AppShell>
  );
}
