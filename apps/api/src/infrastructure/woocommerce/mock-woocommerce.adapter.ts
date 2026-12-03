import { OrderStatus } from '@crm/shared';
import {
  PaginatedWooResponse,
  WooCommercePort,
  WooCustomerPayload,
  WooOrderPayload,
} from '../../application/ports/woocommerce.port';

export class MockWooCommerceAdapter implements WooCommercePort {
  public customers: WooCustomerPayload[] = [
    {
      id: 101,
      email: 'alice.chen@example.com',
      first_name: 'Alice',
      last_name: 'Chen',
      billing: {
        first_name: 'Alice',
        last_name: 'Chen',
        email: 'alice.chen@example.com',
        phone: '+1-555-0101',
        city: 'Seattle',
        country: 'US',
      },
      date_modified_gmt: '2026-11-28T10:00:00',
    },
    {
      id: 102,
      email: 'marcus.vance@example.com',
      first_name: 'Marcus',
      last_name: 'Vance',
      billing: {
        first_name: 'Marcus',
        last_name: 'Vance',
        email: 'marcus.vance@example.com',
        phone: '+1-555-0102',
        city: 'Denver',
        country: 'US',
      },
      date_modified_gmt: '2026-11-29T12:00:00',
    },
  ];

  public orders: WooOrderPayload[] = [
    {
      id: 5001,
      number: 'WC-5001',
      customer_id: 101,
      status: 'completed',
      currency: 'USD',
      total: '124.00',
      total_refunded: '0.00',
      date_created_gmt: '2026-11-20T09:00:00',
      date_modified_gmt: '2026-11-21T10:00:00',
      billing: {
        first_name: 'Alice',
        last_name: 'Chen',
        email: 'alice.chen@example.com',
      },
      line_items: [
        {
          product_id: 1,
          sku: 'ESP-001',
          name: 'Artisan Espresso Blend',
          quantity: 2,
          total: '48.00',
        },
        {
          product_id: 2,
          sku: 'DRP-002',
          name: 'Ceramic Pour-Over Dripper',
          quantity: 1,
          total: '76.00',
        },
      ],
    },
    {
      id: 5002,
      number: 'WC-5002',
      customer_id: 0,
      status: 'processing',
      currency: 'USD',
      total: '89.00',
      total_refunded: '0.00',
      date_created_gmt: '2026-11-29T15:30:00',
      date_modified_gmt: '2026-11-29T15:35:00',
      billing: {
        first_name: 'Elena',
        last_name: 'Rostova',
        email: 'elena.guest@example.com',
        phone: '+1-555-0199',
      },
      line_items: [
        {
          product_id: 3,
          sku: 'KTL-003',
          name: 'Precision Gooseneck Kettle',
          quantity: 1,
          total: '89.00',
        },
      ],
    },
  ];

  public pushedNotes: Array<{ wooOrderId: number; note: string; customerNote: boolean }> = [];

  async fetchCustomersPage(params: {
    page: number;
    perPage: number;
  }): Promise<PaginatedWooResponse<WooCustomerPayload>> {
    const start = (params.page - 1) * params.perPage;
    const items = this.customers.slice(start, start + params.perPage);
    return {
      items,
      total: this.customers.length,
      totalPages: Math.max(1, Math.ceil(this.customers.length / params.perPage)),
      page: params.page,
    };
  }

  async fetchOrdersPage(params: {
    page: number;
    perPage: number;
  }): Promise<PaginatedWooResponse<WooOrderPayload>> {
    const start = (params.page - 1) * params.perPage;
    const items = this.orders.slice(start, start + params.perPage);
    return {
      items,
      total: this.orders.length,
      totalPages: Math.max(1, Math.ceil(this.orders.length / params.perPage)),
      page: params.page,
    };
  }

  async updateOrderStatus(wooOrderId: number, status: OrderStatus): Promise<WooOrderPayload> {
    const found = this.orders.find((o) => o.id === wooOrderId);
    if (!found) {
      return {
        id: wooOrderId,
        number: `WC-${wooOrderId}`,
        customer_id: 0,
        status,
        currency: 'USD',
        total: '0.00',
        date_created_gmt: new Date().toISOString(),
        date_modified_gmt: new Date().toISOString(),
      };
    }
    found.status = status;
    found.date_modified_gmt = new Date().toISOString().replace('Z', '');
    return found;
  }

  async createOrderNote(wooOrderId: number, note: string, customerNote: boolean): Promise<void> {
    this.pushedNotes.push({ wooOrderId, note, customerNote });
  }
}
