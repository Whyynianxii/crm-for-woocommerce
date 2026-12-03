import { DynamicModule, Inject, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Worker } from 'bullmq';
import {
  AUDIT_LOG_REPOSITORY,
  AuditLogRepository,
  COMMUNICATION_REPOSITORY,
  CUSTOMER_REPOSITORY,
  CommunicationRepository,
  CustomerRepository,
  ORDER_REPOSITORY,
  OrderRepository,
  SEGMENT_REPOSITORY,
  SYNC_REPOSITORY,
  SegmentRepository,
  SyncRepository,
  USER_REPOSITORY,
} from '../../application/ports/repositories.port';
import { LLM_PORT, LlmPort } from '../../application/ports/llm.port';
import {
  EVENT_BUS_PORT,
  EventBusPort,
  JOB_QUEUE_PORT,
  JobQueuePort,
  NOTIFICATION_SENDER,
  NotificationSender,
} from '../../application/ports/messaging.port';
import { WOO_COMMERCE_PORT, WooCommercePort } from '../../application/ports/woocommerce.port';
import { AiAgentsUseCase } from '../../application/use-cases/ai/ai-agents.use-case';
import { AnalyticsUseCase } from '../../application/use-cases/analytics/analytics.use-case';
import { AutomationEngineUseCase } from '../../application/use-cases/comms/automation-engine.use-case';
import { CustomerUseCase } from '../../application/use-cases/customers/customer.use-case';
import { OrderUseCase } from '../../application/use-cases/orders/order.use-case';
import { SegmentUseCase } from '../../application/use-cases/segments/segment.use-case';
import { WooSyncUseCase } from '../../application/use-cases/sync/woo-sync.use-case';
import {
  HmacUnsubscribeTokenService,
  JwtTokenService,
  PasswordHasher,
} from '../../infrastructure/auth/crypto-services';
import { APP_CONFIG, AppConfig, loadAppConfig } from '../../infrastructure/config/app-config';
import {
  InMemoryAuditLogRepository,
  InMemoryCommunicationRepository,
  InMemoryCustomerRepository,
  InMemoryDatabase,
  InMemoryOrderRepository,
  InMemorySegmentRepository,
  InMemorySyncRepository,
  InMemoryUserRepository,
  seedInMemoryDatabase,
  seedRichDemoShowcase,
} from '../../infrastructure/in-memory/in-memory-repositories';
import { AnthropicLlmAdapter } from '../../infrastructure/llm/anthropic-llm.adapter';
import { MockLlmAdapter } from '../../infrastructure/llm/mock-llm.adapter';
import {
  InMemoryNotificationSender,
  MailpitSmtpSender,
} from '../../infrastructure/messaging/mailpit-smtp.adapter';
import {
  PrismaAuditLogRepository,
  PrismaCommunicationRepository,
  PrismaCustomerRepository,
  PrismaOrderRepository,
  PrismaSegmentRepository,
  PrismaSyncRepository,
  PrismaUserRepository,
} from '../../infrastructure/prisma/prisma-repositories';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import {
  BullMqJobQueue,
  InMemoryEventBus,
  InMemoryJobQueue,
} from '../../infrastructure/queue/bullmq-queue.adapter';
import { MockWooCommerceAdapter } from '../../infrastructure/woocommerce/mock-woocommerce.adapter';
import { WooCommerceHttpAdapter } from '../../infrastructure/woocommerce/woocommerce-http.adapter';
import { JwtAuthGuard, RolesGuard } from './common/auth.guards';
import { DomainExceptionFilter } from './common/domain-exception.filter';
import { AuthAndHealthController } from './controllers/auth-and-health.controller';
import { CommsController } from './controllers/comms.controller';
import { CustomersController } from './controllers/customers.controller';
import { OrdersController } from './controllers/orders.controller';
import { SegmentsAnalyticsAiController } from './controllers/segments-analytics-ai.controller';
import { SyncAndWebhooksController } from './controllers/sync-and-webhooks.controller';

export interface AppModuleOverrides {
  config?: AppConfig;
  prisma?: PrismaService;
  memoryDb?: InMemoryDatabase;
  wooPort?: WooCommercePort;
  notificationSender?: NotificationSender;
  llmPort?: LlmPort;
}

@Module({})
export class AppModule implements OnModuleInit, OnModuleDestroy {
  private workers: Worker[] = [];
  private sweeperTimer?: NodeJS.Timeout;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(EVENT_BUS_PORT) private readonly eventBus: InMemoryEventBus,
    @Inject(JOB_QUEUE_PORT) private readonly jobQueue: JobQueuePort,
    @Inject(WooSyncUseCase) private readonly syncUseCase: WooSyncUseCase,
    @Inject(AutomationEngineUseCase) private readonly automationUseCase: AutomationEngineUseCase,
  ) {}

  onModuleInit(): void {
    this.automationUseCase.registerObservers(this.eventBus);

    if (this.jobQueue instanceof InMemoryJobQueue) {
      this.jobQueue.handlers = {
        onWebhook: (inboxId) => this.syncUseCase.processWebhookInboxItem(inboxId),
        onAutomationRun: async (runId) => {
          await this.automationUseCase.executeAutomationRun(runId);
        },
      };
    } else if (this.jobQueue instanceof BullMqJobQueue) {
      this.workers = this.jobQueue.startWorkers({
        onWebhook: (inboxId) => this.syncUseCase.processWebhookInboxItem(inboxId),
        onAutomationRun: async (runId) => {
          await this.automationUseCase.executeAutomationRun(runId);
        },
        onDlqReplay: async ({ topicOrJob, payload }) => {
          const topic = topicOrJob.toLowerCase();
          if (topic.startsWith('customer.') && payload.id) {
            await this.syncUseCase.ingestWooCustomer(payload as never);
          } else if (topic === 'order.deleted' && payload.id) {
            await this.syncUseCase.softDeleteWooOrder(Number(payload.id));
          } else if (payload.id) {
            await this.syncUseCase.ingestWooOrder(payload as never);
          }
        },
      });
      this.sweeperTimer = setInterval(() => {
        this.syncUseCase.sweepStaleWebhooks().catch(() => undefined);
        this.syncUseCase.flushPendingOutbox().catch(() => undefined);
      }, 60_000);
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.sweeperTimer) clearInterval(this.sweeperTimer);
    await Promise.all(this.workers.map((w) => w.close()));
    if (this.jobQueue instanceof BullMqJobQueue) {
      await this.jobQueue.close();
    }
  }

  static register(overrides: AppModuleOverrides = {}): DynamicModule {
    const config = overrides.config ?? loadAppConfig();
    const useMemoryStorage = config.storageDriver === 'memory' && !overrides.prisma;
    const memoryDb = overrides.memoryDb ?? new InMemoryDatabase();
    if (useMemoryStorage && memoryDb.users.size === 0) {
      seedInMemoryDatabase(memoryDb, config.storeId);
      if (config.nodeEnv !== 'test') {
        seedRichDemoShowcase(memoryDb, config.storeId);
      }
    }

    const storageProviders = useMemoryStorage
      ? [
          { provide: InMemoryDatabase, useValue: memoryDb },
          { provide: USER_REPOSITORY, useFactory: () => new InMemoryUserRepository(memoryDb) },
          {
            provide: CUSTOMER_REPOSITORY,
            useFactory: () => new InMemoryCustomerRepository(memoryDb),
          },
          { provide: ORDER_REPOSITORY, useFactory: () => new InMemoryOrderRepository(memoryDb) },
          { provide: SYNC_REPOSITORY, useFactory: () => new InMemorySyncRepository(memoryDb) },
          {
            provide: COMMUNICATION_REPOSITORY,
            useFactory: () => new InMemoryCommunicationRepository(memoryDb),
          },
          {
            provide: SEGMENT_REPOSITORY,
            useFactory: () => new InMemorySegmentRepository(memoryDb),
          },
          {
            provide: AUDIT_LOG_REPOSITORY,
            useFactory: () => new InMemoryAuditLogRepository(memoryDb),
          },
        ]
      : [
          overrides.prisma ? { provide: PrismaService, useValue: overrides.prisma } : PrismaService,
          {
            provide: USER_REPOSITORY,
            inject: [PrismaService],
            useFactory: (p: PrismaService) => new PrismaUserRepository(p),
          },
          {
            provide: CUSTOMER_REPOSITORY,
            inject: [PrismaService],
            useFactory: (p: PrismaService) => new PrismaCustomerRepository(p),
          },
          {
            provide: ORDER_REPOSITORY,
            inject: [PrismaService],
            useFactory: (p: PrismaService) => new PrismaOrderRepository(p),
          },
          {
            provide: SYNC_REPOSITORY,
            inject: [PrismaService],
            useFactory: (p: PrismaService) => new PrismaSyncRepository(p),
          },
          {
            provide: COMMUNICATION_REPOSITORY,
            inject: [PrismaService],
            useFactory: (p: PrismaService) => new PrismaCommunicationRepository(p),
          },
          {
            provide: SEGMENT_REPOSITORY,
            inject: [PrismaService],
            useFactory: (p: PrismaService) => new PrismaSegmentRepository(p),
          },
          {
            provide: AUDIT_LOG_REPOSITORY,
            inject: [PrismaService],
            useFactory: (p: PrismaService) => new PrismaAuditLogRepository(p),
          },
        ];

    return {
      module: AppModule,
      controllers: [
        AuthAndHealthController,
        CustomersController,
        OrdersController,
        SyncAndWebhooksController,
        CommsController,
        SegmentsAnalyticsAiController,
      ],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        { provide: PasswordHasher, useClass: PasswordHasher },
        {
          provide: JwtTokenService,
          useFactory: () => new JwtTokenService(config.jwtSecret),
        },
        {
          provide: HmacUnsubscribeTokenService,
          useFactory: () => new HmacUnsubscribeTokenService(config.unsubscribeSecret),
        },
        { provide: InMemoryEventBus, useClass: InMemoryEventBus },
        { provide: EVENT_BUS_PORT, useExisting: InMemoryEventBus },
        {
          provide: JOB_QUEUE_PORT,
          useFactory: (): JobQueuePort =>
            config.queueDriver === 'bullmq'
              ? new BullMqJobQueue(config.redisUrl)
              : new InMemoryJobQueue(),
        },
        {
          provide: WOO_COMMERCE_PORT,
          useFactory: (): WooCommercePort =>
            overrides.wooPort ??
            (config.wooProvider === 'mock'
              ? new MockWooCommerceAdapter()
              : new WooCommerceHttpAdapter(
                  config.wooBaseUrl,
                  config.wooConsumerKey,
                  config.wooConsumerSecret,
                )),
        },
        {
          provide: NOTIFICATION_SENDER,
          useFactory: (): NotificationSender =>
            overrides.notificationSender ??
            (config.emailProvider === 'memory'
              ? new InMemoryNotificationSender()
              : new MailpitSmtpSender(config.smtpHost, config.smtpPort, config.smtpFrom)),
        },
        {
          provide: LLM_PORT,
          useFactory: (): LlmPort =>
            overrides.llmPort ??
            (config.llmProvider === 'anthropic' && config.anthropicApiKey
              ? new AnthropicLlmAdapter(config.anthropicApiKey, config.anthropicModel)
              : new MockLlmAdapter()),
        },
        ...storageProviders,
        {
          provide: WooSyncUseCase,
          inject: [
            WOO_COMMERCE_PORT,
            CUSTOMER_REPOSITORY,
            ORDER_REPOSITORY,
            SYNC_REPOSITORY,
            JOB_QUEUE_PORT,
            EVENT_BUS_PORT,
          ],
          useFactory: (
            woo: WooCommercePort,
            custRepo: CustomerRepository,
            ordRepo: OrderRepository,
            syncRepo: SyncRepository,
            jq: JobQueuePort,
            bus: EventBusPort,
          ) =>
            new WooSyncUseCase(
              config.storeId,
              config.wooWebhookSecret,
              woo,
              custRepo,
              ordRepo,
              syncRepo,
              jq,
              bus,
            ),
        },
        {
          provide: CustomerUseCase,
          inject: [
            CUSTOMER_REPOSITORY,
            ORDER_REPOSITORY,
            COMMUNICATION_REPOSITORY,
            SYNC_REPOSITORY,
            AUDIT_LOG_REPOSITORY,
          ],
          useFactory: (
            custRepo: CustomerRepository,
            ordRepo: OrderRepository,
            commRepo: CommunicationRepository,
            syncRepo: SyncRepository,
            auditRepo: AuditLogRepository,
          ) =>
            new CustomerUseCase(config.storeId, custRepo, ordRepo, commRepo, syncRepo, auditRepo),
        },
        {
          provide: OrderUseCase,
          inject: [
            WOO_COMMERCE_PORT,
            ORDER_REPOSITORY,
            CUSTOMER_REPOSITORY,
            SYNC_REPOSITORY,
            EVENT_BUS_PORT,
          ],
          useFactory: (
            woo: WooCommercePort,
            ordRepo: OrderRepository,
            custRepo: CustomerRepository,
            syncRepo: SyncRepository,
            bus: EventBusPort,
          ) => new OrderUseCase(woo, ordRepo, custRepo, syncRepo, bus),
        },
        {
          provide: AutomationEngineUseCase,
          inject: [
            COMMUNICATION_REPOSITORY,
            CUSTOMER_REPOSITORY,
            ORDER_REPOSITORY,
            NOTIFICATION_SENDER,
            JOB_QUEUE_PORT,
            HmacUnsubscribeTokenService,
          ],
          useFactory: (
            commRepo: CommunicationRepository,
            custRepo: CustomerRepository,
            ordRepo: OrderRepository,
            sender: NotificationSender,
            jq: JobQueuePort,
            unsub: HmacUnsubscribeTokenService,
          ) =>
            new AutomationEngineUseCase(
              config.appBaseUrl,
              commRepo,
              custRepo,
              ordRepo,
              sender,
              jq,
              unsub,
            ),
        },
        {
          provide: SegmentUseCase,
          inject: [SEGMENT_REPOSITORY, CUSTOMER_REPOSITORY, ORDER_REPOSITORY],
          useFactory: (
            segRepo: SegmentRepository,
            custRepo: CustomerRepository,
            ordRepo: OrderRepository,
          ) => new SegmentUseCase(config.storeId, segRepo, custRepo, ordRepo),
        },
        {
          provide: AnalyticsUseCase,
          inject: [CUSTOMER_REPOSITORY, ORDER_REPOSITORY, SEGMENT_REPOSITORY],
          useFactory: (
            custRepo: CustomerRepository,
            ordRepo: OrderRepository,
            segRepo: SegmentRepository,
          ) => new AnalyticsUseCase(config.storeId, custRepo, ordRepo, segRepo),
        },
        {
          provide: AiAgentsUseCase,
          inject: [
            LLM_PORT,
            CUSTOMER_REPOSITORY,
            ORDER_REPOSITORY,
            COMMUNICATION_REPOSITORY,
            AUDIT_LOG_REPOSITORY,
          ],
          useFactory: (
            llm: LlmPort,
            custRepo: CustomerRepository,
            ordRepo: OrderRepository,
            commRepo: CommunicationRepository,
            auditRepo: AuditLogRepository,
          ) => new AiAgentsUseCase(llm, custRepo, ordRepo, commRepo, auditRepo),
        },
        {
          provide: APP_GUARD,
          useClass: JwtAuthGuard,
        },
        {
          provide: APP_GUARD,
          useClass: RolesGuard,
        },
        {
          provide: APP_FILTER,
          useClass: DomainExceptionFilter,
        },
      ],
    };
  }
}
