import {
  AgentAuditLogEntity,
  AutomationRuleEntity,
  AutomationRunEntity,
  CommunicationLogEntity,
  ConsentHistoryEntity,
  CustomerEntity,
  CustomFieldDefinitionEntity,
  DeadLetterEventEntity,
  NoteEntity,
  OrderEntity,
  OutboxEventEntity,
  SegmentEntity,
  SyncCursorEntity,
  TagEntity,
  TemplateEntity,
  UserEntity,
  WebhookInboxEntity,
} from '../../domain/entities/types';
import { OrderStatus } from '@crm/shared';

export interface CustomerListFilter {
  search?: string;
  rfmSegment?: string;
  tag?: string;
  includeMerged?: boolean;
  page?: number;
  pageSize?: number;
}

export interface Customer360View {
  customer: CustomerEntity;
  orders: OrderEntity[];
  tags: TagEntity[];
  notes: NoteEntity[];
  customFields: Array<{ definition: CustomFieldDefinitionEntity; value: unknown }>;
  communications: CommunicationLogEntity[];
  consentHistory: ConsentHistoryEntity[];
}

export interface OrderListFilter {
  search?: string;
  status?: OrderStatus;
  customerId?: string;
  page?: number;
  pageSize?: number;
}

export interface CustomerRepository {
  findById(id: string): Promise<CustomerEntity | null>;
  findByWooId(storeId: string, wooCustomerId: number): Promise<CustomerEntity | null>;
  findByEmail(storeId: string, email: string): Promise<CustomerEntity | null>;
  list(filter: CustomerListFilter): Promise<{ items: CustomerEntity[]; total: number }>;
  listAllActive(storeId: string): Promise<CustomerEntity[]>;
  save(customer: CustomerEntity): Promise<CustomerEntity>;
  upsertByWooIdOrEmail(
    data: Partial<CustomerEntity> & { storeId: string },
  ): Promise<CustomerEntity>;
  getTagsForCustomer(customerId: string): Promise<TagEntity[]>;
  setTagsForCustomer(customerId: string, tagNames: string[]): Promise<TagEntity[]>;
  listAllTags(): Promise<TagEntity[]>;
  deleteTag(tagId: string): Promise<void>;
  addNote(note: NoteEntity): Promise<NoteEntity>;
  listNotes(customerId: string): Promise<NoteEntity[]>;
  listCustomFieldDefinitions(): Promise<CustomFieldDefinitionEntity[]>;
  upsertCustomFieldDefinition(
    def: Omit<CustomFieldDefinitionEntity, 'id'>,
  ): Promise<CustomFieldDefinitionEntity>;
  getCustomFieldsForCustomer(
    customerId: string,
  ): Promise<Array<{ definition: CustomFieldDefinitionEntity; value: unknown }>>;
  setCustomFieldsForCustomer(
    customerId: string,
    values: Record<string, string | number | boolean | null>,
  ): Promise<void>;
  addConsentHistory(entry: ConsentHistoryEntity): Promise<ConsentHistoryEntity>;
  listConsentHistory(customerId: string): Promise<ConsentHistoryEntity[]>;
  mergeCustomers(primaryId: string, secondaryId: string): Promise<CustomerEntity>;
  anonymizeCustomerDeep(customerId: string, redactedEmail: string): Promise<void>;
}

export interface OrderRepository {
  findById(id: string): Promise<OrderEntity | null>;
  findByWooId(storeId: string, wooOrderId: number): Promise<OrderEntity | null>;
  list(filter: OrderListFilter): Promise<{ items: OrderEntity[]; total: number }>;
  listByCustomerId(customerId: string): Promise<OrderEntity[]>;
  listAllNonDeleted(storeId: string): Promise<OrderEntity[]>;
  saveOrderGraph(order: OrderEntity): Promise<OrderEntity>;
  addShipment(shipment: {
    id: string;
    orderId: string;
    carrier: string;
    trackingNumber: string;
    trackingUrl: string;
    shippedAt: Date;
  }): Promise<void>;
}

export interface SyncRepository {
  getCursor(storeId: string, resource: string): Promise<SyncCursorEntity | null>;
  upsertCursor(cursor: SyncCursorEntity): Promise<SyncCursorEntity>;
  insertWebhookInboxIfNew(
    entry: WebhookInboxEntity,
  ): Promise<{ inserted: boolean; record: WebhookInboxEntity }>;
  updateWebhookInboxStatus(
    id: string,
    status: WebhookInboxEntity['status'],
    errorMessage?: string | null,
  ): Promise<void>;
  listStalePendingWebhooks(olderThan: Date): Promise<WebhookInboxEntity[]>;
  findWebhookInboxById(id: string): Promise<WebhookInboxEntity | null>;
  listWebhookInbox(limit?: number): Promise<WebhookInboxEntity[]>;
  enqueueOutboxEvent(event: OutboxEventEntity): Promise<void>;
  listPendingOutboxEvents(limit?: number): Promise<OutboxEventEntity[]>;
  markOutboxPublished(id: string): Promise<void>;
  markOutboxFailed(id: string): Promise<void>;
  recordDeadLetter(dlq: DeadLetterEventEntity): Promise<DeadLetterEventEntity>;
  listDeadLetters(): Promise<DeadLetterEventEntity[]>;
  findDeadLetterById(id: string): Promise<DeadLetterEventEntity | null>;
  markDeadLetterReplayed(id: string): Promise<DeadLetterEventEntity>;
  scrubCustomerPayloads(
    customerId: string,
    wooCustomerId: number | null,
    email: string | null,
  ): Promise<void>;
}

export interface CommunicationRepository {
  listTemplates(): Promise<TemplateEntity[]>;
  findTemplateById(id: string): Promise<TemplateEntity | null>;
  findTemplateByName(name: string): Promise<TemplateEntity | null>;
  saveTemplate(template: TemplateEntity): Promise<TemplateEntity>;
  listAutomationRules(): Promise<AutomationRuleEntity[]>;
  findAutomationRuleById(id: string): Promise<AutomationRuleEntity | null>;
  saveAutomationRule(rule: AutomationRuleEntity): Promise<AutomationRuleEntity>;
  createAutomationRunIfNew(
    run: AutomationRunEntity,
  ): Promise<{ created: boolean; run: AutomationRunEntity }>;
  findAutomationRunById(id: string): Promise<AutomationRunEntity | null>;
  updateAutomationRunStatus(id: string, status: AutomationRunEntity['status']): Promise<void>;
  cancelPendingRunsForCustomer(customerId: string): Promise<void>;
  saveCommunicationLog(log: CommunicationLogEntity): Promise<CommunicationLogEntity>;
  findCommunicationLogById(id: string): Promise<CommunicationLogEntity | null>;
  listCommunicationsByCustomer(customerId: string): Promise<CommunicationLogEntity[]>;
  scrubCustomerCommunications(customerId: string): Promise<void>;
}

export interface SegmentRepository {
  list(): Promise<SegmentEntity[]>;
  findById(id: string): Promise<SegmentEntity | null>;
  save(segment: SegmentEntity): Promise<SegmentEntity>;
  delete(id: string): Promise<void>;
}

export interface UserRepository {
  findByEmail(email: string): Promise<UserEntity | null>;
  findById(id: string): Promise<UserEntity | null>;
  save(user: UserEntity): Promise<UserEntity>;
}

export interface AuditLogRepository {
  save(entry: AgentAuditLogEntity): Promise<AgentAuditLogEntity>;
  list(limit?: number): Promise<AgentAuditLogEntity[]>;
  scrubCustomerAuditLogs(customerId: string): Promise<void>;
}

export const CUSTOMER_REPOSITORY = Symbol('CUSTOMER_REPOSITORY');
export const ORDER_REPOSITORY = Symbol('ORDER_REPOSITORY');
export const SYNC_REPOSITORY = Symbol('SYNC_REPOSITORY');
export const COMMUNICATION_REPOSITORY = Symbol('COMMUNICATION_REPOSITORY');
export const SEGMENT_REPOSITORY = Symbol('SEGMENT_REPOSITORY');
export const USER_REPOSITORY = Symbol('USER_REPOSITORY');
export const AUDIT_LOG_REPOSITORY = Symbol('AUDIT_LOG_REPOSITORY');
