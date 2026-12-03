import { OrderStatus, RfmSegment, SegmentRuleAst, UserRole } from '@crm/shared';

export interface UserEntity {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
  createdAt: Date;
}

export interface CustomerEntity {
  id: string;
  storeId: string;
  wooCustomerId: number | null;
  email: string | null;
  firstName: string;
  lastName: string;
  phone: string;
  billingAddress: Record<string, unknown> | null;
  shippingAddress: Record<string, unknown> | null;
  ltvCents: number;
  ordersCount: number;
  rfmRecency: number;
  rfmFrequency: number;
  rfmMonetary: number;
  rfmSegment: RfmSegment;
  marketingConsent: boolean;
  unsubscribedAt: Date | null;
  anonymizedAt: Date | null;
  mergedIntoId: string | null;
  wooUpdatedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderItemEntity {
  id: string;
  orderId: string;
  wooProductId: number;
  sku: string;
  name: string;
  quantity: number;
  totalCents: number;
}

export interface RefundEntity {
  id: string;
  orderId: string;
  wooRefundId: number | null;
  amountCents: number;
  reason: string;
  createdAt: Date;
}

export interface ShipmentEntity {
  id: string;
  orderId: string;
  carrier: string;
  trackingNumber: string;
  trackingUrl: string;
  shippedAt: Date;
}

export interface OrderStatusHistoryEntity {
  id: string;
  orderId: string;
  fromStatus: OrderStatus;
  toStatus: OrderStatus;
  source: string;
  changedAt: Date;
}

export interface OrderEntity {
  id: string;
  storeId: string;
  wooOrderId: number;
  orderNumber: string;
  customerId: string;
  status: OrderStatus;
  wooSyncStatus: 'SYNCED' | 'SYNCING' | 'FAILED';
  currency: string;
  totalCents: number;
  refundedCents: number;
  wooCreatedAt: Date;
  wooUpdatedAt: Date;
  deletedAt: Date | null;
  canonicalHash: string;
  createdAt: Date;
  updatedAt: Date;
  items?: OrderItemEntity[];
  refunds?: RefundEntity[];
  shipments?: ShipmentEntity[];
  statusHistory?: OrderStatusHistoryEntity[];
}

export interface NoteEntity {
  id: string;
  customerId: string;
  authorUserId: string;
  authorName?: string;
  body: string;
  createdAt: Date;
}

export interface TagEntity {
  id: string;
  name: string;
  color: string;
}

export interface CustomFieldDefinitionEntity {
  id: string;
  key: string;
  label: string;
  fieldType: 'text' | 'number' | 'boolean' | 'select';
  optionsJson: string[] | null;
}

export interface ConsentHistoryEntity {
  id: string;
  customerId: string;
  actorUserId: string | null;
  channel: string;
  consented: boolean;
  source: string;
  createdAt: Date;
}

export interface WebhookInboxEntity {
  id: string;
  deliveryId: string;
  topic: string;
  resourceId: string;
  status: 'PENDING' | 'ENQUEUE_FAILED' | 'PROCESSED' | 'FAILED';
  attempts: number;
  payload: Record<string, unknown>;
  errorMessage: string | null;
  createdAt: Date;
  processedAt: Date | null;
}

export interface OutboxEventEntity {
  id: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: Record<string, unknown>;
  idempotencyKey: string;
  status: 'PENDING' | 'PUBLISHED' | 'FAILED';
  attempts: number;
  createdAt: Date;
  publishedAt: Date | null;
}

export interface DeadLetterEventEntity {
  id: string;
  source: string;
  topicOrJob: string;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  errorMessage: string;
  stackTrace: string;
  status: 'OPEN' | 'REPLAYED' | 'DISMISSED';
  replayCount: number;
  createdAt: Date;
  replayedAt: Date | null;
}

export interface SyncCursorEntity {
  id: string;
  storeId: string;
  resource: string;
  lastPage: number;
  lastSyncedAt: Date | null;
  lastReconcileAt: Date | null;
  status: 'IDLE' | 'RUNNING' | 'FAILED';
}

export interface TemplateEntity {
  id: string;
  name: string;
  channel: 'email';
  subject: string;
  bodyHtml: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface AutomationRuleEntity {
  id: string;
  name: string;
  triggerEvent: string;
  conditionJson: SegmentRuleAst | null;
  delayMinutes: number;
  templateId: string;
  isActive: boolean;
  createdAt: Date;
}

export interface AutomationRunEntity {
  id: string;
  ruleId: string;
  customerId: string;
  triggerEntityId: string;
  idempotencyKey: string;
  status: 'PENDING' | 'SENT' | 'SKIPPED' | 'CANCELLED' | 'FAILED';
  scheduledFor: Date;
  executedAt: Date | null;
}

export interface CommunicationLogEntity {
  id: string;
  customerId: string;
  templateId: string | null;
  automationRunId: string | null;
  channel: string;
  direction: string;
  subject: string;
  bodyHtml: string;
  status: 'DRAFT' | 'QUEUED' | 'SENT' | 'FAILED';
  providerMessageId: string | null;
  approvedByUserId: string | null;
  sentAt: Date | null;
  createdAt: Date;
}

export interface SegmentEntity {
  id: string;
  name: string;
  description: string;
  rulesJson: SegmentRuleAst;
  generatedByAi: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AgentAuditLogEntity {
  id: string;
  userId: string;
  agentType: 'insight' | 'outreach' | 'segment';
  customerId: string | null;
  inputJson: Record<string, unknown>;
  toolCallsJson: Array<{ tool: string; args: Record<string, unknown>; resultPreview: string }>;
  outputJson: Record<string, unknown>;
  status: 'SUCCESS' | 'FAILED' | 'BLOCKED';
  latencyMs: number;
  createdAt: Date;
}
