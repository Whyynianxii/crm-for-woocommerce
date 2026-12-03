import crypto from 'node:crypto';
import { SegmentRuleAst } from '@crm/shared';
import { CustomerEntity, SegmentEntity } from '../../../domain/entities/types';
import { AstSegmentEvaluationStrategy } from '../../../domain/services/segment-rule.evaluator';
import {
  CustomerRepository,
  OrderRepository,
  SegmentRepository,
} from '../../ports/repositories.port';
import { NotFoundError } from '../customers/customer.use-case';

export class SegmentUseCase {
  private readonly evaluator = new AstSegmentEvaluationStrategy();

  constructor(
    private readonly storeId: string,
    private readonly segmentRepo: SegmentRepository,
    private readonly customerRepo: CustomerRepository,
    private readonly orderRepo: OrderRepository,
  ) {}

  async listSegments(): Promise<Array<SegmentEntity & { matchedCount: number }>> {
    const segments = await this.segmentRepo.list();
    const results: Array<SegmentEntity & { matchedCount: number }> = [];
    for (const seg of segments) {
      const matched = await this.evaluateRule(seg.rulesJson);
      results.push({ ...seg, matchedCount: matched.length });
    }
    return results;
  }

  async createOrUpdateSegment(input: {
    id?: string;
    name: string;
    description: string;
    rulesJson: SegmentRuleAst;
    generatedByAi?: boolean;
  }): Promise<SegmentEntity> {
    const existing = input.id ? await this.segmentRepo.findById(input.id) : null;
    const now = new Date();
    return this.segmentRepo.save({
      id: existing?.id ?? crypto.randomUUID(),
      name: input.name.trim(),
      description: input.description.trim(),
      rulesJson: input.rulesJson,
      generatedByAi: input.generatedByAi ?? existing?.generatedByAi ?? false,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
  }

  async deleteSegment(id: string): Promise<void> {
    const existing = await this.segmentRepo.findById(id);
    if (!existing) throw new NotFoundError(`Segment ${id} not found`);
    await this.segmentRepo.delete(id);
  }

  async listCustomersForSegment(id: string): Promise<{
    segment: SegmentEntity;
    customers: CustomerEntity[];
  }> {
    const segment = await this.segmentRepo.findById(id);
    if (!segment) throw new NotFoundError(`Segment ${id} not found`);
    const customers = await this.evaluateRule(segment.rulesJson);
    return { segment, customers };
  }

  async previewRule(rule: SegmentRuleAst): Promise<{ count: number; sample: CustomerEntity[] }> {
    const customers = await this.evaluateRule(rule);
    return {
      count: customers.length,
      sample: customers.slice(0, 20),
    };
  }

  private async evaluateRule(rule: SegmentRuleAst): Promise<CustomerEntity[]> {
    const customers = await this.customerRepo.listAllActive(this.storeId);
    const active = customers.filter((c) => !c.anonymizedAt && !c.mergedIntoId);
    const matched: CustomerEntity[] = [];

    for (const c of active) {
      const tags = (await this.customerRepo.getTagsForCustomer(c.id)).map((t) => t.name);
      const orders = await this.orderRepo.listByCustomerId(c.id);
      const latest = orders[0];
      const daysSinceLastOrder = latest
        ? Math.floor((Date.now() - latest.wooCreatedAt.getTime()) / (1000 * 60 * 60 * 24))
        : null;

      if (
        this.evaluator.matches(
          {
            ltvCents: c.ltvCents,
            ordersCount: c.ordersCount,
            rfmRecency: c.rfmRecency,
            rfmFrequency: c.rfmFrequency,
            rfmMonetary: c.rfmMonetary,
            rfmSegment: c.rfmSegment,
            marketingConsent: c.marketingConsent,
            tags,
            daysSinceLastOrder,
          },
          rule,
        )
      ) {
        matched.push(c);
      }
    }

    return matched;
  }
}
