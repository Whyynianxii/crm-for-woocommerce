'use client';

import { useParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { Button, Card } from '@/components/ui';
import { apiFetch } from '@/lib/api';

export default function UnsubscribePage() {
  const { token } = useParams<{ token: string }>();
  const [state, setState] = useState<{
    loading: boolean;
    valid: boolean;
    unsubscribed: boolean;
  }>({ loading: true, valid: false, unsubscribed: false });

  useEffect(() => {
    apiFetch<{ valid: boolean; unsubscribed: boolean }>(`/unsubscribe/${token}`)
      .then((res) => setState({ loading: false, ...res }))
      .catch(() => setState({ loading: false, valid: false, unsubscribed: false }));
  }, [token]);

  async function confirmUnsubscribe() {
    const res = await apiFetch<{ valid: boolean; unsubscribed: boolean }>(`/unsubscribe/${token}`, {
      method: 'POST',
    });
    setState({ loading: false, ...res });
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <Card className="w-full max-w-md p-8 text-center">
        <h1 className="text-xl font-bold text-slate-900">Email Preferences</h1>
        {state.loading ? (
          <p className="mt-3 text-sm text-slate-500">Verifying link...</p>
        ) : !state.valid ? (
          <p className="mt-3 text-sm text-rose-600">This unsubscribe link is invalid or expired.</p>
        ) : state.unsubscribed ? (
          <p className="mt-3 text-sm text-emerald-700">
            You have been unsubscribed from marketing emails.
          </p>
        ) : (
          <div className="mt-4 space-y-4">
            <p className="text-sm text-slate-600">
              Click below to confirm unsubscribing from marketing communications.
            </p>
            <Button onClick={confirmUnsubscribe}>Confirm Unsubscribe</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
