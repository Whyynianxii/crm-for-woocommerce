'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  CalendarRange,
  Filter,
  LogOut,
  Mail,
  Package,
  PieChart,
  Search,
  ShoppingBag,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { ApiError, apiFetch } from '@/lib/api';
import { Badge, Button, Input } from './ui';

interface AuthMeResponse {
  user: {
    sub: string;
    email: string;
    name: string;
    role: 'admin' | 'agent';
  };
}

const NAV_ITEMS = [
  { href: '/', label: 'Analytics', icon: BarChart3 },
  { href: '/analysis/orders', label: 'Order & Day Analysis', icon: CalendarRange },
  { href: '/analysis/customers', label: 'Customer Analysis', icon: PieChart },
  { href: '/customers', label: 'Customers', icon: Users },
  { href: '/orders', label: 'Orders', icon: ShoppingBag },
  { href: '/workflows', label: 'Workflows', icon: Mail },
  { href: '/segments', label: 'Segments', icon: Filter },
  { href: '/sync-health', label: 'Sync Health', icon: Activity },
];

export function AppShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [quickSearch, setQuickSearch] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiFetch<AuthMeResponse>('/auth/me'),
    retry: false,
  });

  useEffect(() => {
    if (error instanceof ApiError && error.status === 401) {
      router.replace('/login');
    }
  }, [error, router]);

  async function handleLogout() {
    await apiFetch('/auth/logout', { method: 'POST' });
    queryClient.clear();
    router.replace('/login');
  }

  if (isLoading || !data?.user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <p className="text-sm font-medium text-slate-500">Loading CRM workspace...</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-slate-50">
      <aside
        aria-label="Primary Navigation"
        className="flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white"
      >
        <div className="flex items-center gap-2.5 border-b border-slate-200 px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Package className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900">WooCommerce CRM</p>
            <p className="text-xs text-slate-500">Hexagonal Edition</p>
          </div>
        </div>

        <div className="px-3 pt-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (quickSearch.trim()) {
                router.push(`/customers?search=${encodeURIComponent(quickSearch.trim())}`);
              }
            }}
            className="relative"
          >
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <Input
              aria-label="Quick search customers"
              placeholder="Quick customer search..."
              value={quickSearch}
              onChange={(e) => setQuickSearch(e.target.value)}
              className="pl-8 text-xs"
            />
          </form>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                  active
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-slate-900">{data.user.name}</p>
              <p className="truncate text-xs text-slate-500">{data.user.email}</p>
            </div>
            <Badge variant={data.user.role === 'admin' ? 'indigo' : 'neutral'}>
              {data.user.role}
            </Badge>
          </div>
          <Button
            variant="secondary"
            onClick={handleLogout}
            className="mt-3 w-full justify-center text-xs"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </Button>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto">
        <header className="border-b border-slate-200 bg-white px-8 py-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-xl font-bold text-slate-900">{title}</h1>
              {subtitle ? <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p> : null}
            </div>
            {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
          </div>
        </header>
        <div className="mx-auto max-w-7xl p-8">{children}</div>
      </main>
    </div>
  );
}
