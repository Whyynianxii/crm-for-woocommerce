import { DomainEvent } from '../../domain/events/domain-events';

export interface NotificationMessage {
  channel: 'email';
  to: string;
  subject: string;
  html: string;
  headers?: Record<string, string>;
}

export interface NotificationResult {
  providerMessageId: string;
}

export interface NotificationSender {
  readonly channel: 'email';
  send(message: NotificationMessage): Promise<NotificationResult>;
}

export type DomainEventObserver = (event: DomainEvent) => Promise<void>;

export interface EventBusPort {
  subscribe(eventType: string, observer: DomainEventObserver): void;
  publish(event: DomainEvent): Promise<void>;
}

export interface JobQueuePort {
  enqueueWebhookProcessing(inboxId: string, deliveryId: string): Promise<void>;
  enqueueDelayedAutomation(runId: string, delayMs: number): Promise<void>;
  enqueueDeadLetterReplay(
    dlqId: string,
    topicOrJob: string,
    payload: Record<string, unknown>,
  ): Promise<void>;
}

export const NOTIFICATION_SENDER = Symbol('NOTIFICATION_SENDER');
export const EVENT_BUS_PORT = Symbol('EVENT_BUS_PORT');
export const JOB_QUEUE_PORT = Symbol('JOB_QUEUE_PORT');
