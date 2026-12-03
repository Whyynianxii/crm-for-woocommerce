import { OrderStatus } from '@crm/shared';
import {
  PaginatedWooResponse,
  WooCommercePort,
  WooCustomerPayload,
  WooOrderPayload,
} from '../../application/ports/woocommerce.port';

export class WooCommerceHttpAdapter implements WooCommercePort {
  constructor(
    private readonly baseUrl: string,
    private readonly consumerKey: string,
    private readonly consumerSecret: string,
  ) {}

  async fetchCustomersPage(params: {
    page: number;
    perPage: number;
    modifiedAfter?: Date;
  }): Promise<PaginatedWooResponse<WooCustomerPayload>> {
    const query = new URLSearchParams({
      page: String(params.page),
      per_page: String(params.perPage),
      orderby: 'id',
      order: 'asc',
    });
    if (params.modifiedAfter) {
      query.set('modified_after', params.modifiedAfter.toISOString());
    }
    return this.getPaginated<WooCustomerPayload>(
      `/wp-json/wc/v3/customers?${query.toString()}`,
      params.page,
    );
  }

  async fetchOrdersPage(params: {
    page: number;
    perPage: number;
    modifiedAfter?: Date;
  }): Promise<PaginatedWooResponse<WooOrderPayload>> {
    const query = new URLSearchParams({
      page: String(params.page),
      per_page: String(params.perPage),
      orderby: 'id',
      order: 'asc',
    });
    if (params.modifiedAfter) {
      query.set('modified_after', params.modifiedAfter.toISOString());
    }
    return this.getPaginated<WooOrderPayload>(
      `/wp-json/wc/v3/orders?${query.toString()}`,
      params.page,
    );
  }

  async updateOrderStatus(wooOrderId: number, status: OrderStatus): Promise<WooOrderPayload> {
    const res = await this.requestWithRetry(`/wp-json/wc/v3/orders/${wooOrderId}`, {
      method: 'PUT',
      body: JSON.stringify({ status }),
    });
    return (await res.json()) as WooOrderPayload;
  }

  async createOrderNote(wooOrderId: number, note: string, customerNote: boolean): Promise<void> {
    await this.requestWithRetry(`/wp-json/wc/v3/orders/${wooOrderId}/notes`, {
      method: 'POST',
      body: JSON.stringify({ note, customer_note: customerNote }),
    });
  }

  private async getPaginated<T>(path: string, page: number): Promise<PaginatedWooResponse<T>> {
    const res = await this.requestWithRetry(path, { method: 'GET' });
    const items = (await res.json()) as T[];
    const total = Number(res.headers.get('x-wp-total') ?? items.length);
    const totalPages = Math.max(1, Number(res.headers.get('x-wp-totalpages') ?? 1));
    return { items, total, totalPages, page };
  }

  private async requestWithRetry(
    path: string,
    init: RequestInit,
    maxAttempts = 3,
  ): Promise<Response> {
    const auth = Buffer.from(`${this.consumerKey}:${this.consumerSecret}`).toString('base64');
    const url = `${this.baseUrl}${path}`;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const res = await fetch(url, {
        ...init,
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/json',
          'User-Agent': 'CRM-for-WooCommerce/1.0',
          ...(init.headers ?? {}),
        },
        signal: AbortSignal.timeout(15_000),
      });

      if (res.ok) return res;

      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt === maxAttempts) {
        const errBody = await res.text().catch(() => '');
        throw new Error(`WooCommerce HTTP ${res.status} on ${path}: ${errBody.slice(0, 200)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** (attempt - 1)));
    }

    throw new Error(`WooCommerce request exhausted retries: ${path}`);
  }
}
