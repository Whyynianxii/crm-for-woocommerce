import crypto from 'node:crypto';
import { parse } from 'csv-parse/sync';
import { CustomerEntity, NoteEntity } from '../../../domain/entities/types';
import { normalizeEmail } from '../../../domain/value-objects/primitives';
import {
  AuditLogRepository,
  CommunicationRepository,
  Customer360View,
  CustomerListFilter,
  CustomerRepository,
  OrderRepository,
  SyncRepository,
} from '../../ports/repositories.port';
import { DefaultRfmScoringStrategy } from '../../../domain/services/rfm-scoring.strategy';

export interface DuplicateCandidate {
  reason: string;
  primary: CustomerEntity;
  secondary: CustomerEntity;
}

export class CustomerUseCase {
  private readonly rfmStrategy = new DefaultRfmScoringStrategy();

  constructor(
    private readonly storeId: string,
    private readonly customerRepo: CustomerRepository,
    private readonly orderRepo: OrderRepository,
    private readonly commRepo: CommunicationRepository,
    private readonly syncRepo: SyncRepository,
    private readonly auditRepo: AuditLogRepository,
  ) {}

  async list(filter: CustomerListFilter) {
    return this.customerRepo.list(filter);
  }

  async getCustomer360(customerId: string): Promise<Customer360View> {
    const customer = await this.customerRepo.findById(customerId);
    if (!customer) {
      throw new NotFoundError(`Customer ${customerId} not found`);
    }
    const [orders, tags, notes, customFields, communications, consentHistory] = await Promise.all([
      this.orderRepo.listByCustomerId(customerId),
      this.customerRepo.getTagsForCustomer(customerId),
      this.customerRepo.listNotes(customerId),
      this.customerRepo.getCustomFieldsForCustomer(customerId),
      this.commRepo.listCommunicationsByCustomer(customerId),
      this.customerRepo.listConsentHistory(customerId),
    ]);

    return {
      customer,
      orders,
      tags,
      notes,
      customFields,
      communications,
      consentHistory,
    };
  }

  async updateCustomer(
    customerId: string,
    patch: {
      firstName?: string;
      lastName?: string;
      phone?: string;
      tags?: string[];
      customFields?: Record<string, string | number | boolean | null>;
    },
  ): Promise<Customer360View> {
    const customer = await this.customerRepo.findById(customerId);
    if (!customer) throw new NotFoundError(`Customer ${customerId} not found`);
    if (customer.anonymizedAt) {
      throw new ForbiddenOperationError('Cannot modify a GDPR-anonymized customer');
    }

    await this.customerRepo.save({
      ...customer,
      firstName: patch.firstName ?? customer.firstName,
      lastName: patch.lastName ?? customer.lastName,
      phone: patch.phone ?? customer.phone,
      updatedAt: new Date(),
    });

    if (patch.tags) {
      await this.customerRepo.setTagsForCustomer(customerId, patch.tags);
    }
    if (patch.customFields) {
      await this.customerRepo.setCustomFieldsForCustomer(customerId, patch.customFields);
    }

    return this.getCustomer360(customerId);
  }

  async addNote(customerId: string, authorUserId: string, body: string): Promise<NoteEntity> {
    const customer = await this.customerRepo.findById(customerId);
    if (!customer) throw new NotFoundError(`Customer ${customerId} not found`);
    if (customer.anonymizedAt) {
      throw new ForbiddenOperationError('Cannot add notes to a GDPR-anonymized customer');
    }

    return this.customerRepo.addNote({
      id: crypto.randomUUID(),
      customerId,
      authorUserId,
      body: body.trim(),
      createdAt: new Date(),
    });
  }

  async updateConsent(
    customerId: string,
    actorUserId: string,
    marketingConsent: boolean,
    source: string,
  ): Promise<CustomerEntity> {
    const customer = await this.customerRepo.findById(customerId);
    if (!customer) throw new NotFoundError(`Customer ${customerId} not found`);
    if (customer.anonymizedAt) {
      throw new ForbiddenOperationError('Cannot update consent on an anonymized customer');
    }

    const updated = await this.customerRepo.save({
      ...customer,
      marketingConsent,
      unsubscribedAt: marketingConsent ? null : (customer.unsubscribedAt ?? new Date()),
      updatedAt: new Date(),
    });

    await this.customerRepo.addConsentHistory({
      id: crypto.randomUUID(),
      customerId,
      actorUserId,
      channel: 'email',
      consented: marketingConsent,
      source,
      createdAt: new Date(),
    });

    return updated;
  }

  async findDuplicates(): Promise<DuplicateCandidate[]> {
    const customers = await this.customerRepo.listAllActive(this.storeId);
    const active = customers.filter((c) => !c.anonymizedAt && !c.mergedIntoId);
    const candidates: DuplicateCandidate[] = [];
    const seenPairs = new Set<string>();

    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        const a = active[i];
        const b = active[j];
        const pairKey = [a.id, b.id].sort().join(':');
        if (seenPairs.has(pairKey)) continue;

        let reason = '';
        const nameA = `${a.firstName} ${a.lastName}`.trim().toLowerCase();
        const nameB = `${b.firstName} ${b.lastName}`.trim().toLowerCase();

        const digitsA = normalizeDigits(a.phone);
        const digitsB = normalizeDigits(b.phone);
        if (digitsA.length >= 7 && digitsA === digitsB) {
          reason = 'Matching phone number';
        } else if (nameA.length > 3 && nameA === nameB) {
          reason = 'Matching full name';
        } else if (
          a.email &&
          b.email &&
          a.email.split('@')[0].replace(/\+.*/, '') === b.email.split('@')[0].replace(/\+.*/, '') &&
          a.email.split('@')[1] === b.email.split('@')[1]
        ) {
          reason = 'Alias / plus-addressed email match';
        }

        if (reason) {
          seenPairs.add(pairKey);
          const primary =
            a.wooCustomerId && !b.wooCustomerId ? a : a.ltvCents >= b.ltvCents ? a : b;
          const secondary = primary.id === a.id ? b : a;
          candidates.push({ reason, primary, secondary });
        }
      }
    }

    return candidates;
  }

  async mergeCustomers(primaryId: string, secondaryId: string): Promise<Customer360View> {
    if (primaryId === secondaryId) {
      throw new BadRequestError('Cannot merge a customer into itself');
    }
    const primary = await this.customerRepo.findById(primaryId);
    const secondary = await this.customerRepo.findById(secondaryId);
    if (!primary || !secondary) {
      throw new NotFoundError('Both primary and secondary customers must exist');
    }
    if (primary.anonymizedAt || secondary.anonymizedAt) {
      throw new ForbiddenOperationError('Cannot merge GDPR-anonymized customers');
    }

    await this.customerRepo.mergeCustomers(primaryId, secondaryId);

    // Recalculate consolidated LTV & RFM on surviving primary
    const orders = await this.orderRepo.listByCustomerId(primaryId);
    const rfm = this.rfmStrategy.calculate(
      orders.map((o) => ({
        status: o.status,
        totalCents: o.totalCents,
        refundedCents: o.refundedCents,
        wooCreatedAt: o.wooCreatedAt,
        deletedAt: o.deletedAt,
      })),
    );
    const refreshed = await this.customerRepo.findById(primaryId);
    if (refreshed) {
      await this.customerRepo.save({
        ...refreshed,
        ordersCount: rfm.ordersCount,
        ltvCents: rfm.ltvCents,
        rfmRecency: rfm.rfmRecency,
        rfmFrequency: rfm.rfmFrequency,
        rfmMonetary: rfm.rfmMonetary,
        rfmSegment: rfm.rfmSegment,
        updatedAt: new Date(),
      });
    }

    return this.getCustomer360(primaryId);
  }

  async importCsv(
    csvContent: string,
  ): Promise<{ imported: number; errors: Array<{ row: number; error: string }> }> {
    const records = parse(csvContent, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
    }) as Array<Record<string, string>>;

    let imported = 0;
    const errors: Array<{ row: number; error: string }> = [];

    for (let idx = 0; idx < records.length; idx++) {
      const row = records[idx];
      const email = normalizeEmail(row.email);
      if (!email) {
        errors.push({ row: idx + 2, error: 'Missing or invalid email' });
        continue;
      }

      const saved = await this.customerRepo.upsertByWooIdOrEmail({
        storeId: this.storeId,
        email,
        firstName: (row.firstName ?? row.first_name)?.trim() || undefined,
        lastName: (row.lastName ?? row.last_name)?.trim() || undefined,
        phone: row.phone?.trim() || undefined,
        marketingConsent:
          row.marketingConsent !== undefined && row.marketingConsent !== ''
            ? row.marketingConsent.toLowerCase() === 'true'
            : undefined,
      });

      if (row.tags) {
        const tagList = row.tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
        if (tagList.length > 0) {
          await this.customerRepo.setTagsForCustomer(saved.id, tagList);
        }
      }
      imported++;
    }

    return { imported, errors };
  }

  async exportCsv(filter: CustomerListFilter): Promise<string> {
    const { items } = await this.customerRepo.list({ ...filter, page: 1, pageSize: 5000 });
    const header = [
      'id',
      'email',
      'firstName',
      'lastName',
      'phone',
      'ltvCents',
      'ordersCount',
      'rfmSegment',
      'marketingConsent',
    ].join(',');
    const rows = items.map((c) =>
      [
        c.id,
        csvCell(c.email ?? ''),
        csvCell(c.firstName),
        csvCell(c.lastName),
        csvCell(c.phone),
        String(c.ltvCents),
        String(c.ordersCount),
        csvCell(c.rfmSegment),
        String(c.marketingConsent),
      ].join(','),
    );
    return [header, ...rows].join('\n');
  }

  async gdprExport(customerId: string): Promise<Record<string, unknown>> {
    const view = await this.getCustomer360(customerId);
    return {
      exportedAt: new Date().toISOString(),
      customer: view.customer,
      orders: view.orders,
      notes: view.notes,
      tags: view.tags,
      customFields: view.customFields,
      communications: view.communications,
      consentHistory: view.consentHistory,
    };
  }

  async gdprDelete(customerId: string): Promise<{ anonymized: true; customerId: string }> {
    const customer = await this.customerRepo.findById(customerId);
    if (!customer) throw new NotFoundError(`Customer ${customerId} not found`);

    const redactedEmail = `anonymized-${customer.id}@redacted.invalid`;
    await this.commRepo.cancelPendingRunsForCustomer(customerId);
    await this.commRepo.scrubCustomerCommunications(customerId);
    await this.auditRepo.scrubCustomerAuditLogs(customerId);
    await this.syncRepo.scrubCustomerPayloads(customerId, customer.wooCustomerId, customer.email);
    await this.customerRepo.anonymizeCustomerDeep(customerId, redactedEmail);

    return { anonymized: true, customerId };
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class BadRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadRequestError';
  }
}

export class ForbiddenOperationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ForbiddenOperationError';
  }
}

function normalizeDigits(phone: string): string {
  return phone.replace(/\D/g, '');
}

function csvCell(value: string): string {
  // Defend against CSV formula injection and properly quote commas/quotes
  const sanitized = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${sanitized.replace(/"/g, '""')}"`;
}
