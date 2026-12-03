import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WooCommerceHttpAdapter } from '../../src/infrastructure/woocommerce/woocommerce-http.adapter';

function loadFixture<T>(name: string): T {
  const raw = fs.readFileSync(path.resolve(__dirname, '../fixtures/woocommerce', name), 'utf8');
  return JSON.parse(raw) as T;
}

describe('WooCommerceHttpAdapter Contract Tests (Recorded Fixtures)', () => {
  let server: http.Server;
  let baseUrl = '';
  let seenAuthHeader = '';
  let order429Count = 0;

  beforeAll(async () => {
    const customerFixture = loadFixture<Record<string, unknown>>('customer-created.json');
    const orderFixture = loadFixture<Record<string, unknown>>('order-created.json');
    const guestOrderFixture = loadFixture<Record<string, unknown>>('order-guest-checkout.json');

    server = http.createServer((req, res) => {
      seenAuthHeader = req.headers.authorization ?? '';
      const url = new URL(req.url ?? '/', 'http://localhost');

      if (url.pathname === '/wp-json/wc/v3/customers') {
        const page = Number(url.searchParams.get('page') ?? '1');
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('X-WP-Total', '1');
        res.setHeader('X-WP-TotalPages', '1');
        res.end(JSON.stringify(page === 1 ? [customerFixture] : []));
        return;
      }

      if (url.pathname === '/wp-json/wc/v3/orders') {
        const page = Number(url.searchParams.get('page') ?? '1');
        if (page === 1 && order429Count === 0) {
          order429Count++;
          res.statusCode = 429;
          res.end('Rate limited');
          return;
        }
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('X-WP-Total', '2');
        res.setHeader('X-WP-TotalPages', '2');
        res.end(JSON.stringify(page === 1 ? [orderFixture] : [guestOrderFixture]));
        return;
      }

      if (url.pathname === '/wp-json/wc/v3/orders/9001' && req.method === 'PUT') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const parsed = JSON.parse(body) as { status: string };
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ...orderFixture, status: parsed.status }));
        });
        return;
      }

      if (url.pathname === '/wp-json/wc/v3/orders/9001/notes' && req.method === 'POST') {
        res.statusCode = 201;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ id: 77 }));
        return;
      }

      res.statusCode = 404;
      res.end('Not found');
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('fetches paginated customers and orders with X-WP-TotalPages and retries 429', async () => {
    const adapter = new WooCommerceHttpAdapter(baseUrl, 'ck_test', 'cs_test');

    const customers = await adapter.fetchCustomersPage({ page: 1, perPage: 50 });
    expect(customers.total).toBe(1);
    expect(customers.totalPages).toBe(1);
    expect(customers.items[0].email).toBe('claire.dubois@example.com');
    expect(seenAuthHeader).toMatch(/^Basic /);

    const page1 = await adapter.fetchOrdersPage({ page: 1, perPage: 1 });
    expect(page1.totalPages).toBe(2);
    expect(page1.items[0].id).toBe(9001);

    const page2 = await adapter.fetchOrdersPage({ page: 2, perPage: 1 });
    expect(page2.items[0].customer_id).toBe(0);
  });

  it('pushes order status updates and customer notes to WooCommerce REST v3', async () => {
    const adapter = new WooCommerceHttpAdapter(baseUrl, 'ck_test', 'cs_test');
    const updated = await adapter.updateOrderStatus(9001, 'refunded');
    expect(updated.status).toBe('refunded');

    await expect(
      adapter.createOrderNote(9001, 'Shipped via UPS 1Z999', true),
    ).resolves.toBeUndefined();
  });
});
