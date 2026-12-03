export const APP_CONFIG = Symbol('APP_CONFIG');

export interface AppConfig {
  nodeEnv: string;
  apiPort: number;
  appBaseUrl: string;
  storageDriver: 'prisma' | 'memory';
  queueDriver: 'bullmq' | 'memory';
  wooProvider: 'http' | 'mock';
  emailProvider: 'smtp' | 'memory';
  llmProvider: 'anthropic' | 'mock';
  redisUrl: string;
  jwtSecret: string;
  unsubscribeSecret: string;
  cookieSecure: boolean;
  storeId: string;
  wooBaseUrl: string;
  wooConsumerKey: string;
  wooConsumerSecret: string;
  wooWebhookSecret: string;
  smtpHost: string;
  smtpPort: number;
  smtpFrom: string;
  anthropicApiKey: string;
  anthropicModel: string;
}

export function loadAppConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV ?? 'development';
  const isProd = nodeEnv === 'production';

  const jwtSecret =
    env.JWT_SECRET ?? (isProd ? '' : 'dev_only_jwt_secret_minimum_32_characters_long');
  const unsubscribeSecret =
    env.UNSUBSCRIBE_SECRET ?? (isProd ? '' : 'dev_only_unsub_secret_minimum_32_chars');
  const wooWebhookSecret = env.WOO_WEBHOOK_SECRET ?? (isProd ? '' : 'dev_only_woo_webhook_secret');

  if (isProd) {
    if (jwtSecret.length < 32) {
      throw new Error('JWT_SECRET must be set (>= 32 chars) in production');
    }
    if (unsubscribeSecret.length < 32) {
      throw new Error('UNSUBSCRIBE_SECRET must be set (>= 32 chars) in production');
    }
    if (!wooWebhookSecret) {
      throw new Error('WOO_WEBHOOK_SECRET must be set in production');
    }
  }

  return {
    nodeEnv,
    apiPort: Number(env.API_PORT ?? 4000),
    appBaseUrl: env.APP_BASE_URL ?? 'http://localhost:3000',
    storageDriver: env.STORAGE_DRIVER === 'memory' ? 'memory' : 'prisma',
    queueDriver: env.QUEUE_DRIVER === 'memory' ? 'memory' : 'bullmq',
    wooProvider: env.WOO_PROVIDER === 'mock' ? 'mock' : 'http',
    emailProvider: env.EMAIL_PROVIDER === 'memory' ? 'memory' : 'smtp',
    llmProvider: env.LLM_PROVIDER === 'anthropic' ? 'anthropic' : 'mock',
    redisUrl: env.REDIS_URL ?? 'redis://localhost:6379',
    jwtSecret,
    unsubscribeSecret,
    cookieSecure: env.COOKIE_SECURE === 'true',
    storeId: env.WOO_STORE_ID ?? 'default-store',
    wooBaseUrl: (env.WOO_BASE_URL ?? 'http://localhost:8080').replace(/\/+$/, ''),
    wooConsumerKey: env.WOO_CONSUMER_KEY ?? '',
    wooConsumerSecret: env.WOO_CONSUMER_SECRET ?? '',
    wooWebhookSecret,
    smtpHost: env.SMTP_HOST ?? 'localhost',
    smtpPort: Number(env.SMTP_PORT ?? 1025),
    smtpFrom: env.SMTP_FROM ?? 'WooCommerce CRM <crm@crm-demo.local>',
    anthropicApiKey: env.ANTHROPIC_API_KEY ?? '',
    anthropicModel: env.ANTHROPIC_MODEL ?? 'claude-sonnet-4-20250514',
  };
}
