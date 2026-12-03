import crypto from 'node:crypto';
import { expect, test } from '@playwright/test';

const WOO_SECRET = process.env.WOO_WEBHOOK_SECRET ?? 'e2e_woo_webhook_secret';

test('critical flow: signed webhook -> customer 360 -> automation email logged -> AI HITL outreach', async ({
  page,
  request,
}) => {
  // 1. Login via UI
  await page.goto('/login');
  await page.getByLabel('Email Address').fill('admin@crm-demo.local');
  await page.getByLabel('Password').fill('ChangeMeAdmin123!');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByRole('heading', { name: /Analytics & CRM Overview/i })).toBeVisible();

  // 2. Send signed WooCommerce order.created webhook for a brand-new customer
  const payload = {
    id: 9501,
    number: 'WC-9501',
    customer_id: 750,
    status: 'completed',
    currency: 'USD',
    total: '135.00',
    total_refunded: '0.00',
    date_created_gmt: '2026-12-03T06:00:00',
    date_modified_gmt: '2026-12-03T06:05:00',
    billing: {
      first_name: 'Nora',
      last_name: 'Lin',
      email: 'nora.lin@example.com',
      phone: '+1-555-0177',
    },
    line_items: [
      {
        product_id: 10,
        sku: 'ESP-001',
        name: 'Artisan Espresso Blend',
        quantity: 2,
        total: '135.00',
      },
    ],
  };
  const raw = JSON.stringify(payload);
  const sig = crypto
    .createHmac('sha256', WOO_SECRET)
    .update(Buffer.from(raw, 'utf8'))
    .digest('base64');

  const whRes = await request.post('http://localhost:4000/api/v1/webhooks/woocommerce', {
    headers: {
      'Content-Type': 'application/json',
      'x-wc-webhook-signature': sig,
      'x-wc-webhook-delivery-id': `e2e-deliv-${Date.now()}`,
      'x-wc-webhook-topic': 'order.created',
    },
    data: raw,
  });
  expect(whRes.ok()).toBe(true);

  // 3. Verify Nora Lin appears in Customers list and open Customer 360
  await page.goto('/customers');
  await page.getByLabel('Search customers', { exact: true }).fill('nora.lin');
  await expect(page.getByRole('link', { name: 'Nora Lin' })).toBeVisible();
  await page.getByRole('link', { name: 'Nora Lin' }).click();

  await expect(page.getByRole('heading', { name: 'Nora Lin' })).toBeVisible();
  await expect(page.getByText('$135.00').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: /Unified Customer Timeline/i })).toBeVisible();

  // 4. Verify First Purchase Thank-You automation email was logged in Communication Log
  await expect(
    page.getByText('Welcome Nora! Thank you for order #WC-9501', { exact: true }),
  ).toBeVisible();

  // 5. Run AI Insight Agent & Outreach HITL Draft -> Approve & Send
  await page.getByRole('button', { name: 'Run Insight Agent' }).click();
  await expect(page.getByText(/Next Best Action:/i)).toBeVisible();

  await page.getByRole('button', { name: 'Draft Outreach Email' }).click();
  await expect(page.getByText(/AI Outreach Draft \(Human Approval Required\)/i)).toBeVisible();
  await page.getByRole('button', { name: 'Approve & Send Email' }).click();
  await expect(page.getByText(/Approved outreach email sent and logged/i)).toBeVisible();

  // 6. Visit Order & Day Analysis, Customer Analysis, Orders, Segments, Sync Health & Workflows
  await page.goto('/analysis/orders');
  await expect(page.getByRole('heading', { name: /Order & Day Analysis/i })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Orders Per Day' })).toBeVisible();
  await expect(page.getByText(/Highest Orders \(Top 5\)/i)).toBeVisible();
  await expect(page.getByText(/Least Orders \(Lowest 5\)/i)).toBeVisible();

  await page.goto('/analysis/customers');
  await expect(page.getByRole('heading', { name: /Customer & Product Analysis/i })).toBeVisible();
  await expect(page.getByText(/Customer Health Score \(0–100\)/i)).toBeVisible();
  await expect(page.getByText(/Top 10 Customers by Lifetime Spending/i)).toBeVisible();

  await page.goto('/orders');
  await expect(page.getByRole('heading', { name: /^Orders$/i })).toBeVisible();
  await page.goto('/segments');
  await expect(page.getByRole('heading', { name: /Segments & AI Segment Builder/i })).toBeVisible();
  await page.goto('/sync-health');
  await expect(
    page.getByRole('heading', { name: /Sync Health, DLQ & AI Audit Logs/i }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: /AI Agent Tool-Call Audit Logs/i })).toBeVisible();
  await page.goto('/workflows');
  await expect(page.getByText('First Purchase Thank-You').first()).toBeVisible();
});
