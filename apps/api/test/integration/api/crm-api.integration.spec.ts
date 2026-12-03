import 'reflect-metadata';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadAppConfig } from '../../../src/infrastructure/config/app-config';
import { InMemoryNotificationSender } from '../../../src/infrastructure/messaging/mailpit-smtp.adapter';
import { AppModule } from '../../../src/interfaces/http/app.module';

describe('CRM API Supertest Integration (Auth, RBAC, Webhooks, Workflows, AI HITL, GDPR)', () => {
  let app: INestApplication;
  const sender = new InMemoryNotificationSender();
  const webhookSecret = 'integration_woo_secret';
  let adminToken = '';
  let agentToken = '';

  beforeAll(async () => {
    const config = loadAppConfig({
      NODE_ENV: 'test',
      STORAGE_DRIVER: 'memory',
      QUEUE_DRIVER: 'memory',
      WOO_PROVIDER: 'mock',
      EMAIL_PROVIDER: 'memory',
      LLM_PROVIDER: 'mock',
      JWT_SECRET: 'integration_jwt_secret_minimum_32_chars_long',
      UNSUBSCRIBE_SECRET: 'integration_unsub_secret_minimum_32_chars',
      WOO_WEBHOOK_SECRET: webhookSecret,
    });

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register({ config, notificationSender: sender })],
    }).compile();

    app = moduleRef.createNestApplication({ rawBody: true });
    app.use(cookieParser());
    await app.init();

    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'admin@crm-demo.local', password: 'ChangeMeAdmin123!' })
      .expect(200);
    adminToken = adminLogin.body.token;

    const agentLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'agent@crm-demo.local', password: 'ChangeMeAgent123!' })
      .expect(200);
    agentToken = agentLogin.body.token;
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('enforces RBAC (401 unauthenticated, 403 agent on admin routes) and health check', async () => {
    await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    await request(app.getHttpServer()).get('/api/v1/customers').expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/sync/backfill')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(403);
  });

  it('executes full E2E API flow: signed webhook -> customer 360 -> automation email -> AI HITL outreach -> GDPR delete', async () => {
    const orderFixtureRaw = fs.readFileSync(
      path.resolve(__dirname, '../../fixtures/woocommerce/order-created.json'),
      'utf8',
    );
    const sig = crypto
      .createHmac('sha256', webhookSecret)
      .update(Buffer.from(orderFixtureRaw, 'utf8'))
      .digest('base64');

    // Invalid signature -> 401
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/woocommerce')
      .set('x-wc-webhook-signature', 'invalid')
      .set('x-wc-webhook-topic', 'order.created')
      .set('Content-Type', 'application/json')
      .send(orderFixtureRaw)
      .expect(401);

    // Valid signature -> 200 & triggers First Purchase Thank-You email
    await request(app.getHttpServer())
      .post('/api/v1/webhooks/woocommerce')
      .set('x-wc-webhook-signature', sig)
      .set('x-wc-webhook-delivery-id', 'int-deliv-9001')
      .set('x-wc-webhook-topic', 'order.created')
      .set('Content-Type', 'application/json')
      .send(orderFixtureRaw)
      .expect(200);

    expect(sender.sent.some((m) => m.to === 'claire.dubois@example.com')).toBe(true);

    // Lookup Claire in Customer list & Customer 360
    const listRes = await request(app.getHttpServer())
      .get('/api/v1/customers?search=claire.dubois')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
    expect(listRes.body.items).toHaveLength(1);
    const claireId = listRes.body.items[0].id;

    const c360 = await request(app.getHttpServer())
      .get(`/api/v1/customers/${claireId}`)
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
    expect(c360.body.customer.ltvCents).toBe(14950);
    expect(c360.body.communications).toHaveLength(1);

    // AI Insight & Outreach Draft -> Edit -> Approve Send
    const insight = await request(app.getHttpServer())
      .post(`/api/v1/ai/customers/${claireId}/insights`)
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
    expect(insight.body.insight.nextBestAction).toBeTruthy();

    const draftRes = await request(app.getHttpServer())
      .post(`/api/v1/ai/customers/${claireId}/outreach-draft`)
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ goal: 'VIP follow-up' })
      .expect(200);
    expect(draftRes.body.draft.status).toBe('DRAFT');

    await request(app.getHttpServer())
      .post('/api/v1/communications/send')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({
        customerId: claireId,
        draftId: draftRes.body.draft.id,
        subject: draftRes.body.draft.subject,
        bodyHtml: draftRes.body.draft.bodyHtml,
      })
      .expect(200);

    // Admin GDPR delete anonymizes Claire
    await request(app.getHttpServer())
      .post(`/api/v1/customers/${claireId}/gdpr-delete`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const afterGdpr = await request(app.getHttpServer())
      .get(`/api/v1/customers/${claireId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(afterGdpr.body.customer.email).toContain('redacted.invalid');
  });
});
