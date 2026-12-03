import sanitizeHtml from 'sanitize-html';
import { TemplateEntity } from '../../../domain/entities/types';

export interface TemplateContext {
  customer: {
    firstName: string;
    lastName: string;
    email: string;
    ltvFormatted: string;
  };
  order?: {
    orderNumber: string;
    totalFormatted: string;
    status: string;
  };
  shipment?: {
    carrier: string;
    trackingNumber: string;
    trackingUrl: string;
  };
  unsubscribeUrl: string;
}

export interface RenderedMessage {
  channel: 'email';
  subject: string;
  bodyHtml: string;
}

/**
 * Factory pattern: constructs safe, channel-specific rendered messages from templates.
 */
export class MessageTemplateFactory {
  createMessage(template: TemplateEntity, context: TemplateContext): RenderedMessage {
    const vars = this.flattenContext(context);
    const rawSubject = this.interpolate(template.subject, vars, false);
    const safeSubject = rawSubject.replace(/[\r\n]+/g, ' ').trim();

    const rawBody = this.interpolate(template.bodyHtml, vars, true);
    const safeBodyHtml = sanitizeHtml(rawBody, {
      allowedTags: sanitizeHtml.defaults.allowedTags.concat(['h1', 'h2', 'img']),
      allowedAttributes: {
        ...sanitizeHtml.defaults.allowedAttributes,
        a: ['href', 'name', 'target', 'rel'],
        img: ['src', 'alt'],
      },
      allowedSchemes: ['http', 'https', 'mailto'],
    });

    return {
      channel: template.channel,
      subject: safeSubject,
      bodyHtml: safeBodyHtml,
    };
  }

  private flattenContext(ctx: TemplateContext): Record<string, string> {
    return {
      'customer.firstName': ctx.customer.firstName || 'there',
      'customer.lastName': ctx.customer.lastName || '',
      'customer.email': ctx.customer.email,
      'customer.ltvFormatted': ctx.customer.ltvFormatted,
      'order.orderNumber': ctx.order?.orderNumber ?? '',
      'order.totalFormatted': ctx.order?.totalFormatted ?? '',
      'order.status': ctx.order?.status ?? '',
      'shipment.carrier': ctx.shipment?.carrier ?? '',
      'shipment.trackingNumber': ctx.shipment?.trackingNumber ?? '',
      'shipment.trackingUrl': ctx.shipment?.trackingUrl ?? '',
      unsubscribeUrl: ctx.unsubscribeUrl,
    };
  }

  private interpolate(input: string, vars: Record<string, string>, escapeValues: boolean): string {
    return input.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_match, key: string) => {
      const value = vars[key] ?? '';
      return escapeValues ? escapeHtml(value) : value;
    });
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
