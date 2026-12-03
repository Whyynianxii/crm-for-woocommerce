import { PrismaClient } from '@prisma/client';
import { PasswordHasher } from '../auth/crypto-services';

async function main() {
  const prisma = new PrismaClient();
  const hasher = new PasswordHasher();

  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? 'admin@crm-demo.local';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? 'ChangeMeAdmin123!';
  const agentEmail = process.env.SEED_AGENT_EMAIL ?? 'agent@crm-demo.local';
  const agentPassword = process.env.SEED_AGENT_PASSWORD ?? 'ChangeMeAgent123!';

  await prisma.user.upsert({
    where: { email: adminEmail.toLowerCase() },
    create: {
      email: adminEmail.toLowerCase(),
      passwordHash: hasher.hash(adminPassword),
      name: 'Nian Admin',
      role: 'admin',
    },
    update: {},
  });

  await prisma.user.upsert({
    where: { email: agentEmail.toLowerCase() },
    create: {
      email: agentEmail.toLowerCase(),
      passwordHash: hasher.hash(agentPassword),
      name: 'Sam Agent',
      role: 'agent',
    },
    update: {},
  });

  const tWelcome = await prisma.template.upsert({
    where: { name: 'First Purchase Thank-You' },
    create: {
      name: 'First Purchase Thank-You',
      channel: 'email',
      subject: 'Welcome {{customer.firstName}}! Thank you for order #{{order.orderNumber}}',
      bodyHtml:
        '<h2>Thank you, {{customer.firstName}}!</h2><p>We received your first order <strong>#{{order.orderNumber}}</strong> ({{order.totalFormatted}}).</p><p><a href="{{unsubscribeUrl}}">Unsubscribe</a></p>',
    },
    update: {},
  });

  const tShipped = await prisma.template.upsert({
    where: { name: 'Order Shipped Notification' },
    create: {
      name: 'Order Shipped Notification',
      channel: 'email',
      subject: 'Your order #{{order.orderNumber}} has shipped via {{shipment.carrier}}',
      bodyHtml:
        '<p>Hi {{customer.firstName}},</p><p>Order <strong>#{{order.orderNumber}}</strong> shipped via <strong>{{shipment.carrier}}</strong>. Tracking: <code>{{shipment.trackingNumber}}</code>.</p><p><a href="{{unsubscribeUrl}}">Unsubscribe</a></p>',
    },
    update: {},
  });

  const tWinback = await prisma.template.upsert({
    where: { name: '60-Day Win-Back' },
    create: {
      name: '60-Day Win-Back',
      channel: 'email',
      subject: 'We miss you, {{customer.firstName}} — fresh roast waiting',
      bodyHtml:
        '<p>Hi {{customer.firstName}},</p><p>It has been 60 days since your last order. Come back for our latest blend!</p><p><a href="{{unsubscribeUrl}}">Unsubscribe</a></p>',
    },
    update: {},
  });

  const tReview = await prisma.template.upsert({
    where: { name: 'Post-Purchase Review Request' },
    create: {
      name: 'Post-Purchase Review Request',
      channel: 'email',
      subject: 'How was your order #{{order.orderNumber}}, {{customer.firstName}}?',
      bodyHtml:
        '<p>Hi {{customer.firstName}},</p><p>We would love your quick review on order #{{order.orderNumber}}.</p><p><a href="{{unsubscribeUrl}}">Unsubscribe</a></p>',
    },
    update: {},
  });

  const existingRules = await prisma.automationRule.count();
  if (existingRules === 0) {
    await prisma.automationRule.createMany({
      data: [
        {
          name: 'First Purchase Thank-You',
          triggerEvent: 'order.completed',
          conditionJson: {
            combinator: 'AND',
            conditions: [{ field: 'ordersCount', operator: 'eq', value: 1 }],
          },
          delayMinutes: 0,
          templateId: tWelcome.id,
          isActive: true,
        },
        {
          name: 'Order Shipped Notification',
          triggerEvent: 'order.shipped',
          delayMinutes: 0,
          templateId: tShipped.id,
          isActive: true,
        },
        {
          name: '60-Day Win-Back Campaign',
          triggerEvent: 'customer.inactive_60d',
          conditionJson: {
            combinator: 'AND',
            conditions: [{ field: 'marketingConsent', operator: 'eq', value: true }],
          },
          delayMinutes: 0,
          templateId: tWinback.id,
          isActive: true,
        },
        {
          name: '7-Day Review Request',
          triggerEvent: 'order.completed',
          delayMinutes: 10080,
          templateId: tReview.id,
          isActive: true,
        },
      ],
    });
  }

  await prisma.customFieldDefinition.upsert({
    where: { key: 'preferred_roast' },
    create: {
      key: 'preferred_roast',
      label: 'Preferred Roast',
      fieldType: 'select',
      optionsJson: ['Light', 'Medium', 'Dark'],
    },
    update: {},
  });

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
