import crypto from 'node:crypto';
import sanitizeHtml from 'sanitize-html';
import { DomainEvent } from '../../../domain/events/domain-events';
import {
  AutomationRuleEntity,
  CommunicationLogEntity,
  CustomerEntity,
  TemplateEntity,
} from '../../../domain/entities/types';
import { AstSegmentEvaluationStrategy } from '../../../domain/services/segment-rule.evaluator';
import { centsToDecimalString } from '../../../domain/value-objects/primitives';
import { EventBusPort, JobQueuePort, NotificationSender } from '../../ports/messaging.port';
import {
  CommunicationRepository,
  CustomerRepository,
  OrderRepository,
} from '../../ports/repositories.port';
import { NotFoundError, ForbiddenOperationError } from '../customers/customer.use-case';
import { MessageTemplateFactory } from './template-factory';

export interface UnsubscribeTokenPort {
  sign(customerId: string): string;
  verify(token: string): string | null;
}

export class AutomationEngineUseCase {
  private readonly factory = new MessageTemplateFactory();
  private readonly segmentEvaluator = new AstSegmentEvaluationStrategy();

  constructor(
    private readonly appBaseUrl: string,
    private readonly commRepo: CommunicationRepository,
    private readonly customerRepo: CustomerRepository,
    private readonly orderRepo: OrderRepository,
    private readonly sender: NotificationSender,
    private readonly jobQueue: JobQueuePort,
    private readonly unsubTokens: UnsubscribeTokenPort,
  ) {}

  registerObservers(eventBus: EventBusPort): void {
    eventBus.subscribe('order.created', async (e) => {
      await this.handleDomainEvent(e);
    });
    eventBus.subscribe('order.completed', async (e) => {
      await this.handleDomainEvent(e);
    });
    eventBus.subscribe('order.shipped', async (e) => {
      await this.handleDomainEvent(e);
    });
    eventBus.subscribe('customer.inactive_60d', async (e) => {
      await this.handleDomainEvent(e);
    });
  }

  async handleDomainEvent(event: DomainEvent): Promise<number> {
    const customerId = String(event.payload.customerId ?? '');
    if (!customerId) return 0;

    const rules = (await this.commRepo.listAutomationRules()).filter(
      (r) => r.isActive && r.triggerEvent === event.eventType,
    );
    if (rules.length === 0) return 0;

    const customer = await this.customerRepo.findById(customerId);
    if (!customer || customer.anonymizedAt || !customer.email) return 0;

    let enrolled = 0;
    for (const rule of rules) {
      if (!(await this.matchesRuleConditions(customer, rule))) {
        continue;
      }

      const idempotencyKey =
        event.eventType === 'customer.inactive_60d'
          ? `${rule.id}:${event.idempotencyKey}`
          : `${rule.id}:${customer.id}:${event.aggregateId}`;
      const scheduledFor = new Date(Date.now() + rule.delayMinutes * 60_000);
      const { created, run } = await this.commRepo.createAutomationRunIfNew({
        id: crypto.randomUUID(),
        ruleId: rule.id,
        customerId: customer.id,
        triggerEntityId: event.aggregateId,
        idempotencyKey,
        status: 'PENDING',
        scheduledFor,
        executedAt: null,
      });

      if (!created) continue;

      if (rule.delayMinutes === 0) {
        await this.executeAutomationRun(run.id, event.payload);
      } else {
        await this.jobQueue.enqueueDelayedAutomation(run.id, rule.delayMinutes * 60_000);
      }
      enrolled++;
    }
    return enrolled;
  }

  async executeAutomationRun(
    runId: string,
    eventPayload: Record<string, unknown> = {},
  ): Promise<CommunicationLogEntity | null> {
    const run = await this.commRepo.findAutomationRunById(runId);
    if (!run || run.status !== 'PENDING') return null;

    const rule = await this.commRepo.findAutomationRuleById(run.ruleId);
    const customer = await this.customerRepo.findById(run.customerId);
    const template = rule ? await this.commRepo.findTemplateById(rule.templateId) : null;

    // Execution-time re-check: GDPR deletion, unsubscribe, consent, or rule deactivation
    if (
      !rule ||
      !rule.isActive ||
      !template ||
      !customer ||
      customer.anonymizedAt ||
      !customer.email ||
      customer.unsubscribedAt ||
      !customer.marketingConsent
    ) {
      await this.commRepo.updateAutomationRunStatus(run.id, 'SKIPPED');
      return null;
    }

    if (!(await this.matchesRuleConditions(customer, rule))) {
      await this.commRepo.updateAutomationRunStatus(run.id, 'SKIPPED');
      return null;
    }

    const orders = await this.orderRepo.listByCustomerId(customer.id);
    const triggerOrder = orders.find((o) => o.id === run.triggerEntityId) ?? orders[0];
    const latestShipment =
      triggerOrder?.shipments && triggerOrder.shipments.length > 0
        ? triggerOrder.shipments[triggerOrder.shipments.length - 1]
        : undefined;
    const token = this.unsubTokens.sign(customer.id);
    const unsubscribeUrl = `${this.appBaseUrl}/unsubscribe/${token}`;

    const rendered = this.factory.createMessage(template, {
      customer: {
        firstName: customer.firstName,
        lastName: customer.lastName,
        email: customer.email,
        ltvFormatted: `$${centsToDecimalString(customer.ltvCents)}`,
      },
      order: triggerOrder
        ? {
            orderNumber: triggerOrder.orderNumber,
            totalFormatted: `$${centsToDecimalString(triggerOrder.totalCents)}`,
            status: triggerOrder.status,
          }
        : undefined,
      shipment: eventPayload.trackingNumber
        ? {
            carrier: String(eventPayload.carrier ?? ''),
            trackingNumber: String(eventPayload.trackingNumber ?? ''),
            trackingUrl: String(eventPayload.trackingUrl ?? ''),
          }
        : latestShipment
          ? {
              carrier: latestShipment.carrier,
              trackingNumber: latestShipment.trackingNumber,
              trackingUrl: latestShipment.trackingUrl,
            }
          : undefined,
      unsubscribeUrl,
    });

    // Claim run before external SMTP call to avoid duplicate sends on concurrent retries
    await this.commRepo.updateAutomationRunStatus(run.id, 'SENT');
    try {
      const sendRes = await this.sender.send({
        channel: 'email',
        to: customer.email,
        subject: rendered.subject,
        html: rendered.bodyHtml,
        headers: {
          'List-Unsubscribe': `<${this.appBaseUrl}/api/proxy/api/v1/unsubscribe/${token}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      });

      return this.commRepo.saveCommunicationLog({
        id: crypto.randomUUID(),
        customerId: customer.id,
        templateId: template.id,
        automationRunId: run.id,
        channel: 'email',
        direction: 'outbound',
        subject: rendered.subject,
        bodyHtml: rendered.bodyHtml,
        status: 'SENT',
        providerMessageId: sendRes.providerMessageId,
        approvedByUserId: null,
        sentAt: new Date(),
        createdAt: new Date(),
      });
    } catch {
      await this.commRepo.updateAutomationRunStatus(run.id, 'FAILED');
      return this.commRepo.saveCommunicationLog({
        id: crypto.randomUUID(),
        customerId: customer.id,
        templateId: template.id,
        automationRunId: run.id,
        channel: 'email',
        direction: 'outbound',
        subject: rendered.subject,
        bodyHtml: rendered.bodyHtml,
        status: 'FAILED',
        providerMessageId: null,
        approvedByUserId: null,
        sentAt: null,
        createdAt: new Date(),
      });
    }
  }

  async sendApprovedEmail(input: {
    customerId: string;
    approvedByUserId: string;
    draftId?: string;
    templateId?: string;
    subject: string;
    bodyHtml: string;
  }): Promise<CommunicationLogEntity> {
    const customer = await this.customerRepo.findById(input.customerId);
    if (!customer) throw new NotFoundError(`Customer ${input.customerId} not found`);
    if (customer.anonymizedAt || !customer.email) {
      throw new ForbiddenOperationError('Cannot email an anonymized or email-less customer');
    }
    if (customer.unsubscribedAt || !customer.marketingConsent) {
      throw new ForbiddenOperationError('Customer has unsubscribed from outreach');
    }

    const safeSubject = input.subject.replace(/[\r\n]+/g, ' ').trim();
    const safeBodyHtml = sanitizeHtml(input.bodyHtml, {
      allowedTags: sanitizeHtml.defaults.allowedTags.concat(['h1', 'h2']),
      allowedSchemes: ['http', 'https', 'mailto'],
    });
    const existingDraft = input.draftId
      ? await this.commRepo.findCommunicationLogById(input.draftId)
      : null;
    if (existingDraft) {
      if (existingDraft.customerId !== input.customerId) {
        throw new ForbiddenOperationError('Draft does not belong to the specified customer');
      }
      if (existingDraft.status !== 'DRAFT') {
        throw new ForbiddenOperationError('Communication log is not an editable DRAFT');
      }
    }

    const token = this.unsubTokens.sign(customer.id);
    const sendRes = await this.sender.send({
      channel: 'email',
      to: customer.email,
      subject: safeSubject,
      html: safeBodyHtml,
      headers: {
        'List-Unsubscribe': `<${this.appBaseUrl}/api/proxy/api/v1/unsubscribe/${token}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    });

    return this.commRepo.saveCommunicationLog({
      id: existingDraft?.id ?? crypto.randomUUID(),
      customerId: customer.id,
      templateId: input.templateId ?? existingDraft?.templateId ?? null,
      automationRunId: null,
      channel: 'email',
      direction: 'outbound',
      subject: safeSubject,
      bodyHtml: safeBodyHtml,
      status: 'SENT',
      providerMessageId: sendRes.providerMessageId,
      approvedByUserId: input.approvedByUserId,
      sentAt: new Date(),
      createdAt: existingDraft?.createdAt ?? new Date(),
    });
  }

  async updateDraft(
    draftId: string,
    patch: { subject?: string; bodyHtml?: string },
  ): Promise<CommunicationLogEntity> {
    const existing = await this.commRepo.findCommunicationLogById(draftId);
    if (!existing) throw new NotFoundError(`Draft ${draftId} not found`);
    if (existing.status !== 'DRAFT') {
      throw new ForbiddenOperationError('Only DRAFT communications can be edited');
    }
    return this.commRepo.saveCommunicationLog({
      ...existing,
      subject: patch.subject ? patch.subject.replace(/[\r\n]+/g, ' ').trim() : existing.subject,
      bodyHtml: patch.bodyHtml
        ? sanitizeHtml(patch.bodyHtml, {
            allowedTags: sanitizeHtml.defaults.allowedTags.concat(['h1', 'h2']),
            allowedSchemes: ['http', 'https', 'mailto'],
          })
        : existing.bodyHtml,
    });
  }

  async inspectUnsubscribeToken(token: string): Promise<{ valid: boolean; unsubscribed: boolean }> {
    const customerId = this.unsubTokens.verify(token);
    if (!customerId) return { valid: false, unsubscribed: false };
    const customer = await this.customerRepo.findById(customerId);
    if (!customer) return { valid: false, unsubscribed: false };
    return { valid: true, unsubscribed: Boolean(customer.unsubscribedAt) };
  }

  async executeUnsubscribeToken(token: string): Promise<{ valid: boolean; unsubscribed: boolean }> {
    const customerId = this.unsubTokens.verify(token);
    if (!customerId) return { valid: false, unsubscribed: false };
    const customer = await this.customerRepo.findById(customerId);
    if (!customer) return { valid: false, unsubscribed: false };

    if (!customer.unsubscribedAt) {
      await this.customerRepo.save({
        ...customer,
        marketingConsent: false,
        unsubscribedAt: new Date(),
        updatedAt: new Date(),
      });
      await this.customerRepo.addConsentHistory({
        id: crypto.randomUUID(),
        customerId: customer.id,
        actorUserId: null,
        channel: 'email',
        consented: false,
        source: 'unsubscribe_link',
        createdAt: new Date(),
      });
    }
    return { valid: true, unsubscribed: true };
  }

  async listTemplates(): Promise<TemplateEntity[]> {
    return this.commRepo.listTemplates();
  }

  async saveTemplate(input: {
    id?: string;
    name: string;
    subject: string;
    bodyHtml: string;
  }): Promise<TemplateEntity> {
    const now = new Date();
    const existing = input.id ? await this.commRepo.findTemplateById(input.id) : null;
    return this.commRepo.saveTemplate({
      id: existing?.id ?? crypto.randomUUID(),
      name: input.name.trim(),
      channel: 'email',
      subject: input.subject.replace(/[\r\n]+/g, ' ').trim(),
      bodyHtml: sanitizeHtml(input.bodyHtml, {
        allowedTags: sanitizeHtml.defaults.allowedTags.concat(['h1', 'h2', 'img']),
        allowedAttributes: {
          ...sanitizeHtml.defaults.allowedAttributes,
          a: ['href', 'name', 'target', 'rel'],
          img: ['src', 'alt'],
        },
        allowedSchemes: ['http', 'https', 'mailto'],
      }),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
  }

  async runWinbackSweep(
    storeId: string,
    inactiveDays = 60,
  ): Promise<{ evaluated: number; enrolled: number }> {
    const customers = await this.customerRepo.listAllActive(storeId);
    const cutoff = Date.now() - inactiveDays * 86400_000;
    let evaluated = 0;
    let enrolled = 0;

    for (const customer of customers) {
      if (
        customer.anonymizedAt ||
        customer.mergedIntoId ||
        !customer.email ||
        !customer.marketingConsent ||
        customer.unsubscribedAt
      ) {
        continue;
      }
      const orders = await this.orderRepo.listByCustomerId(customer.id);
      const qualifying = orders.filter(
        (o) => !o.deletedAt && (o.status === 'completed' || o.status === 'processing'),
      );
      if (qualifying.length === 0) continue;

      evaluated++;
      const latest = qualifying.reduce(
        (a, b) => (b.wooCreatedAt > a.wooCreatedAt ? b : a),
        qualifying[0],
      );
      if (latest.wooCreatedAt.getTime() <= cutoff) {
        const count = await this.handleDomainEvent({
          eventType: 'customer.inactive_60d',
          aggregateType: 'customer',
          aggregateId: customer.id,
          idempotencyKey: `customer.inactive_60d:${customer.id}:${new Date().toISOString().slice(0, 7)}`,
          occurredAt: new Date().toISOString(),
          payload: { customerId: customer.id, daysInactive: inactiveDays },
        });
        enrolled += count;
      }
    }

    return { evaluated, enrolled };
  }

  private async matchesRuleConditions(
    customer: CustomerEntity,
    rule: AutomationRuleEntity,
  ): Promise<boolean> {
    if (!rule.conditionJson) return true;
    const tags = (await this.customerRepo.getTagsForCustomer(customer.id)).map((t) => t.name);
    const orders = await this.orderRepo.listByCustomerId(customer.id);
    const latest = orders[0];
    const daysSinceLastOrder = latest
      ? Math.floor((Date.now() - latest.wooCreatedAt.getTime()) / (1000 * 60 * 60 * 24))
      : null;

    return this.segmentEvaluator.matches(
      {
        ltvCents: customer.ltvCents,
        ordersCount: customer.ordersCount,
        rfmRecency: customer.rfmRecency,
        rfmFrequency: customer.rfmFrequency,
        rfmMonetary: customer.rfmMonetary,
        rfmSegment: customer.rfmSegment,
        marketingConsent: customer.marketingConsent,
        tags,
        daysSinceLastOrder,
      },
      rule.conditionJson,
    );
  }
}
