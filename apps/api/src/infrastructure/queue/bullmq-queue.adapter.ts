import crypto from 'node:crypto';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { DomainEvent } from '../../domain/events/domain-events';
import {
  DomainEventObserver,
  EventBusPort,
  JobQueuePort,
} from '../../application/ports/messaging.port';

export class InMemoryEventBus implements EventBusPort {
  private readonly observers = new Map<string, DomainEventObserver[]>();

  subscribe(eventType: string, observer: DomainEventObserver): void {
    const list = this.observers.get(eventType) ?? [];
    list.push(observer);
    this.observers.set(eventType, list);
  }

  async publish(event: DomainEvent): Promise<void> {
    const list = this.observers.get(event.eventType) ?? [];
    for (const observer of list) {
      await observer(event);
    }
  }
}

export interface InMemoryQueueHandlers {
  onWebhook?: (inboxId: string) => Promise<void>;
  onAutomationRun?: (runId: string) => Promise<void>;
}

export class InMemoryJobQueue implements JobQueuePort {
  public handlers: InMemoryQueueHandlers = {};
  public readonly replayedJobs: Array<{ dlqId: string; topicOrJob: string }> = [];

  async enqueueWebhookProcessing(inboxId: string, _deliveryId: string): Promise<void> {
    if (this.handlers.onWebhook) {
      await this.handlers.onWebhook(inboxId);
    }
  }

  async enqueueDelayedAutomation(runId: string, delayMs: number): Promise<void> {
    if (delayMs === 0 && this.handlers.onAutomationRun) {
      await this.handlers.onAutomationRun(runId);
    }
  }

  async enqueueDeadLetterReplay(
    dlqId: string,
    topicOrJob: string,
    _payload: Record<string, unknown>,
  ): Promise<void> {
    this.replayedJobs.push({ dlqId, topicOrJob });
  }
}

export class BullMqJobQueue implements JobQueuePort {
  private readonly connection: IORedis;
  private readonly webhookQueue: Queue;
  private readonly automationQueue: Queue;
  private readonly dlqReplayQueue: Queue;

  constructor(redisUrl: string) {
    this.connection = new IORedis(redisUrl, { maxRetriesPerRequest: null });
    this.webhookQueue = new Queue('crm-webhooks', { connection: this.connection });
    this.automationQueue = new Queue('crm-automations', { connection: this.connection });
    this.dlqReplayQueue = new Queue('crm-dlq-replay', { connection: this.connection });
  }

  async enqueueWebhookProcessing(inboxId: string, deliveryId: string): Promise<void> {
    await this.webhookQueue.add(
      'process-webhook',
      { inboxId, deliveryId },
      {
        jobId: `wh-${deliveryId}`,
        attempts: 5,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 500,
      },
    );
  }

  async enqueueDelayedAutomation(runId: string, delayMs: number): Promise<void> {
    await this.automationQueue.add(
      'execute-automation',
      { runId },
      {
        jobId: `auto-${runId}`,
        delay: delayMs,
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
      },
    );
  }

  async enqueueDeadLetterReplay(
    dlqId: string,
    topicOrJob: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    // Always use a fresh jobId so previously failed BullMQ jobIds never collide
    const freshJobId = `replay-${dlqId}-${crypto.randomUUID()}`;
    await this.dlqReplayQueue.add(
      'replay-dlq',
      { dlqId, topicOrJob, payload },
      { jobId: freshJobId, attempts: 3 },
    );
  }

  startWorkers(handlers: {
    onWebhook: (inboxId: string) => Promise<void>;
    onAutomationRun: (runId: string) => Promise<void>;
    onDlqReplay: (payload: {
      dlqId: string;
      topicOrJob: string;
      payload: Record<string, unknown>;
    }) => Promise<void>;
  }): Worker[] {
    const w1 = new Worker(
      'crm-webhooks',
      async (job) => {
        await handlers.onWebhook(String(job.data.inboxId));
      },
      { connection: this.connection },
    );
    const w2 = new Worker(
      'crm-automations',
      async (job) => {
        await handlers.onAutomationRun(String(job.data.runId));
      },
      { connection: this.connection },
    );
    const w3 = new Worker(
      'crm-dlq-replay',
      async (job) => {
        await handlers.onDlqReplay(
          job.data as { dlqId: string; topicOrJob: string; payload: Record<string, unknown> },
        );
      },
      { connection: this.connection },
    );
    return [w1, w2, w3];
  }

  async close(): Promise<void> {
    await Promise.all([
      this.webhookQueue.close(),
      this.automationQueue.close(),
      this.dlqReplayQueue.close(),
      this.connection.quit(),
    ]);
  }
}
