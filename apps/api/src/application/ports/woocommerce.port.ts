import { OrderStatus } from '@crm/shared';

export interface WooAddressPayload {
  first_name?: string;
  last_name?: string;
  company?: string;
  address_1?: string;
  address_2?: string;
  city?: string;
  state?: string;
  postcode?: string;
  country?: string;
  email?: string;
  phone?: string;
}

export interface WooCustomerPayload {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  username?: string;
  billing?: WooAddressPayload;
  shipping?: WooAddressPayload;
  date_created_gmt?: string;
  date_modified_gmt?: string;
}

export interface WooOrderLineItemPayload {
  id?: number;
  product_id: number;
  sku?: string;
  name: string;
  quantity: number;
  total: string;
}

export interface WooOrderRefundPayload {
  id: number;
  reason?: string;
  total: string;
  date_created_gmt?: string;
}

export interface WooOrderPayload {
  id: number;
  number?: string;
  customer_id: number;
  status: string;
  currency: string;
  total: string;
  total_refunded?: string;
  date_created_gmt: string;
  date_modified_gmt: string;
  billing?: WooAddressPayload;
  shipping?: WooAddressPayload;
  line_items?: WooOrderLineItemPayload[];
  refunds?: WooOrderRefundPayload[];
}

export interface PaginatedWooResponse<T> {
  items: T[];
  total: number;
  totalPages: number;
  page: number;
}

export interface WooCommercePort {
  fetchCustomersPage(params: {
    page: number;
    perPage: number;
    modifiedAfter?: Date;
  }): Promise<PaginatedWooResponse<WooCustomerPayload>>;

  fetchOrdersPage(params: {
    page: number;
    perPage: number;
    modifiedAfter?: Date;
  }): Promise<PaginatedWooResponse<WooOrderPayload>>;

  updateOrderStatus(wooOrderId: number, status: OrderStatus): Promise<WooOrderPayload>;

  createOrderNote(wooOrderId: number, note: string, customerNote: boolean): Promise<void>;
}

export const WOO_COMMERCE_PORT = Symbol('WOO_COMMERCE_PORT');
