import { SegmentCondition, SegmentRuleAst } from '@crm/shared';

export interface CustomerRuleContext {
  ltvCents: number;
  ordersCount: number;
  rfmRecency: number;
  rfmFrequency: number;
  rfmMonetary: number;
  rfmSegment: string;
  marketingConsent: boolean;
  tags: string[];
  daysSinceLastOrder: number | null;
}

export interface SegmentEvaluationStrategy {
  matches(customer: CustomerRuleContext, rule: SegmentRuleAst): boolean;
}

export class AstSegmentEvaluationStrategy implements SegmentEvaluationStrategy {
  matches(customer: CustomerRuleContext, rule: SegmentRuleAst): boolean {
    if (rule.conditions.length === 0) return false;
    if (rule.combinator === 'AND') {
      return rule.conditions.every((cond) => this.evaluateCondition(customer, cond));
    }
    return rule.conditions.some((cond) => this.evaluateCondition(customer, cond));
  }

  private evaluateCondition(customer: CustomerRuleContext, cond: SegmentCondition): boolean {
    const actual = customer[cond.field];
    const target = cond.value;

    if (actual === null || actual === undefined) {
      return cond.operator === 'neq' ? true : false;
    }

    switch (cond.operator) {
      case 'eq':
        return actual === target;
      case 'neq':
        return actual !== target;
      case 'gt':
        return typeof actual === 'number' && typeof target === 'number' && actual > target;
      case 'gte':
        return typeof actual === 'number' && typeof target === 'number' && actual >= target;
      case 'lt':
        return typeof actual === 'number' && typeof target === 'number' && actual < target;
      case 'lte':
        return typeof actual === 'number' && typeof target === 'number' && actual <= target;
      case 'contains':
        if (Array.isArray(actual) && typeof target === 'string') {
          return actual.map((t) => t.toLowerCase()).includes(target.toLowerCase());
        }
        if (typeof actual === 'string' && typeof target === 'string') {
          return actual.toLowerCase().includes(target.toLowerCase());
        }
        return false;
      case 'in':
        if (Array.isArray(target)) {
          if (Array.isArray(actual)) {
            return actual.some((item) => target.includes(item));
          }
          return target.includes(String(actual));
        }
        return false;
      default:
        return false;
    }
  }
}
