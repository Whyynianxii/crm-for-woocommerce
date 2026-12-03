import { execSync } from 'node:child_process';
import path from 'node:path';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer } from '@testcontainers/redis';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PrismaCustomerRepository,
  PrismaOrderRepository,
  PrismaSyncRepository,
} from '../../../src/infrastructure/prisma/prisma-repositories';

const hasDocker = process.env.RUN_DOCKER_TESTS === 'true';

describe.skipIf(!hasDocker)('PostgreSQL + Redis Testcontainers Integration', () => {
  let prisma: PrismaClient;
  let pgStop: () => Promise<void>;
  let redisStop: () => Promise<void>;

  beforeAll(async () => {
    const pg = await new PostgreSqlContainer('postgres:16-alpine').start();
    const redis = await new RedisContainer('redis:7-alpine').start();
    pgStop = async () => {
      await pg.stop();
    };
    redisStop = async () => {
      await redis.stop();
    };

    const dbUrl = pg.getConnectionUri();
    execSync(`npx prisma db push --schema=prisma/schema.prisma`, {
      cwd: path.resolve(__dirname, '../../..'),
      env: { ...process.env, DATABASE_URL: dbUrl },
      stdio: 'inherit',
    });

    prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    await prisma.$connect();
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await pgStop?.();
    await redisStop?.();
  });

  it('persists customers, orders, and idempotent WebhookInbox in real PostgreSQL', async () => {
    const custRepo = new PrismaCustomerRepository(prisma);
    const ordRepo = new PrismaOrderRepository(prisma);
    const syncRepo = new PrismaSyncRepository(prisma);

    const cust = await custRepo.upsertByWooIdOrEmail({
      storeId: 'tc-store',
      email: 'tc@example.com',
      firstName: 'Test',
      lastName: 'Container',
    });
    expect(cust.email).toBe('tc@example.com');

    const inbox1 = await syncRepo.insertWebhookInboxIfNew({
      id: crypto.randomUUID(),
      deliveryId: 'tc-deliv-1',
      topic: 'order.created',
      resourceId: '1',
      status: 'PENDING',
      attempts: 0,
      payload: { id: 1 },
      errorMessage: null,
      createdAt: new Date(),
      processedAt: null,
    });
    const inbox2 = await syncRepo.insertWebhookInboxIfNew({
      id: crypto.randomUUID(),
      deliveryId: 'tc-deliv-1',
      topic: 'order.created',
      resourceId: '1',
      status: 'PENDING',
      attempts: 0,
      payload: { id: 1 },
      errorMessage: null,
      createdAt: new Date(),
      processedAt: null,
    });
    expect(inbox1.inserted).toBe(true);
    expect(inbox2.inserted).toBe(false);
    expect(await ordRepo.listByCustomerId(cust.id)).toHaveLength(0);
  });
});
