import { z } from 'zod';

export const UserRoleSchema = z.enum(['admin', 'agent']);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const OrderStatusSchema = z.enum([
  'pending',
  'processing',
  'on-hold',
  'completed',
  'cancelled',
  'refunded',
  'failed',
  'deleted',
]);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const QUALIFYING_LTV_STATUSES: readonly OrderStatus[] = ['processing', 'completed'];

export const RfmSegmentSchema = z.enum([
  'champions',
  'loyal',
  'potential_loyalist',
  'at_risk',
  'hibernating',
  'new_customers',
  'prospect',
]);
export type RfmSegment = z.infer<typeof RfmSegmentSchema>;

export const SegmentFieldSchema = z.enum([
  'ltvCents',
  'ordersCount',
  'rfmRecency',
  'rfmFrequency',
  'rfmMonetary',
  'rfmSegment',
  'marketingConsent',
  'tags',
  'daysSinceLastOrder',
]);
export type SegmentField = z.infer<typeof SegmentFieldSchema>;

export const SegmentOperatorSchema = z.enum([
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'contains',
  'in',
]);
export type SegmentOperator = z.infer<typeof SegmentOperatorSchema>;

export const SegmentConditionSchema = z.object({
  field: SegmentFieldSchema,
  operator: SegmentOperatorSchema,
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]),
});
export type SegmentCondition = z.infer<typeof SegmentConditionSchema>;

export const SegmentRuleAstSchema = z.object({
  combinator: z.enum(['AND', 'OR']),
  conditions: z.array(SegmentConditionSchema).min(1).max(12),
});
export type SegmentRuleAst = z.infer<typeof SegmentRuleAstSchema>;

export const AutomationTriggerSchema = z.enum([
  'order.created',
  'order.completed',
  'order.shipped',
  'customer.inactive_60d',
]);
export type AutomationTrigger = z.infer<typeof AutomationTriggerSchema>;

export const InsightAgentOutputSchema = z.object({
  summary: z.string().min(10).max(1200),
  riskLevel: z.enum(['low', 'medium', 'high']),
  nextBestAction: z.string().min(5).max(500),
  talkingPoints: z.array(z.string().min(3).max(300)).min(1).max(5),
});
export type InsightAgentOutput = z.infer<typeof InsightAgentOutputSchema>;

export const OutreachAgentOutputSchema = z.object({
  subject: z.string().min(3).max(200),
  bodyHtml: z.string().min(10).max(8000),
  rationale: z.string().min(5).max(500),
});
export type OutreachAgentOutput = z.infer<typeof OutreachAgentOutputSchema>;

export const SegmentAgentOutputSchema = z.object({
  suggestedName: z.string().min(2).max(100),
  description: z.string().min(5).max(400),
  rules: SegmentRuleAstSchema,
});
export type SegmentAgentOutput = z.infer<typeof SegmentAgentOutputSchema>;

export const LoginRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

export const UpdateOrderStatusSchema = z.object({
  status: OrderStatusSchema,
  reason: z.string().max(300).optional(),
  pushToWoo: z.boolean().default(true),
});

export const CreateShipmentSchema = z.object({
  carrier: z.string().min(1).max(80),
  trackingNumber: z.string().min(2).max(120),
  trackingUrl: z.string().url().optional().or(z.literal('')),
  notifyCustomer: z.boolean().default(true),
});

export const CreateNoteSchema = z.object({
  body: z.string().min(1).max(4000),
});

export const UpdateCustomerSchema = z.object({
  firstName: z.string().max(100).optional(),
  lastName: z.string().max(100).optional(),
  phone: z.string().max(50).optional(),
  tags: z.array(z.string().min(1).max(50)).optional(),
  customFields: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
});

export const UpdateConsentSchema = z.object({
  marketingConsent: z.boolean(),
  source: z.string().min(2).max(60).default('crm_manual'),
});

export const MergeCustomersSchema = z.object({
  primaryCustomerId: z.string().uuid(),
  secondaryCustomerId: z.string().uuid(),
});

export const CreateTemplateSchema = z.object({
  name: z.string().min(2).max(100),
  channel: z.enum(['email']).default('email'),
  subject: z.string().min(2).max(200),
  bodyHtml: z.string().min(5).max(20000),
});

export const CreateAutomationSchema = z.object({
  name: z.string().min(2).max(120),
  triggerEvent: AutomationTriggerSchema,
  conditionJson: SegmentRuleAstSchema.nullable().optional(),
  delayMinutes: z.number().int().min(0).max(525600).default(0),
  templateId: z.string().uuid(),
  isActive: z.boolean().default(true),
});

export const SendCommunicationSchema = z.object({
  customerId: z.string().uuid(),
  draftId: z.string().uuid().optional(),
  templateId: z.string().uuid().optional(),
  subject: z.string().min(2).max(200),
  bodyHtml: z.string().min(2).max(20000),
});

export const CreateSegmentSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(400).default(''),
  rulesJson: SegmentRuleAstSchema,
  generatedByAi: z.boolean().default(false),
});
