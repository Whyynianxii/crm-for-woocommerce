# Architecture Overview (`docs/ARCHITECTURE.md`)

## 1. Hexagonal Layering (Ports & Adapters)

```text
packages/shared/src/index.ts        # Shared Zod schemas, enums, AST rule contracts
apps/api/src/
├── domain/                         # Pure TypeScript business rules (zero framework imports)
│   ├── entities/types.ts
│   ├── events/domain-events.ts
│   ├── services/
│   │   ├── order-state-machine.ts  # State Machine pattern
│   │   ├── rfm-scoring.strategy.ts # Strategy pattern (RFM scoring)
│   │   └── segment-rule.evaluator.ts # Strategy pattern (AST segment evaluation)
│   └── value-objects/primitives.ts # Email normalization, cents conversion, canonicalHash
├── application/                    # Use cases & abstract outbound ports
│   ├── ports/                      # WooCommercePort, Repositories, NotificationSender, LlmPort
│   └── use-cases/                  # Sync, Customers/GDPR, Orders, Comms/Factory, Segments, Analytics, AI
├── infrastructure/                 # Swappable concrete adapters
│   ├── auth/                       # scrypt PasswordHasher, JwtTokenService, HMAC Unsubscribe
│   ├── in-memory/                  # Deterministic InMemory repositories & demo seed
│   ├── llm/                        # AnthropicLlmAdapter + MockLlmAdapter
│   ├── messaging/                  # MailpitSmtpSender + InMemoryNotificationSender
│   ├── prisma/                     # PrismaService + Prisma PostgreSQL repositories + seed
│   ├── queue/                      # BullMqJobQueue + InMemoryJobQueue + InMemoryEventBus
│   └── woocommerce/                # WooCommerceHttpAdapter + MockWooCommerceAdapter
└── interfaces/http/                # NestJS controllers, raw-body webhooks, RBAC guards, Swagger
```

## 2. Named Design Patterns Inventory

| Pattern | Implementation | Purpose |
| :--- | :--- | :--- |
| **Adapter** | `WooCommerceHttpAdapter`, `MockWooCommerceAdapter`, `AnthropicLlmAdapter`, `MockLlmAdapter` | Isolates REST v3 HTTP & Anthropic tool-use APIs behind hexagonal ports. |
| **Repository** | `CustomerRepository`, `OrderRepository`, `SyncRepository`, etc. (`Prisma*` & `InMemory*`) | Abstracts PostgreSQL/Prisma persistence from domain & application logic. |
| **Strategy** | `RfmScoringStrategy`, `SegmentEvaluationStrategy`, `NotificationSender` | Swaps scoring rules, segment AST evaluation, and delivery channels cleanly. |
| **Observer** | `EventBusPort` (`InMemoryEventBus`) + `AutomationEngineUseCase.registerObservers()` | Decouples order/customer lifecycle events from downstream automation enrollment. |
| **Outbox + Idempotency** | `WebhookInbox` (`UNIQUE(deliveryId)`), `OutboxEvent` (`UNIQUE(idempotencyKey)`), `AutomationRun` | Prevents duplicate processing, handles Redis enqueue failures, and guards echo loops via `canonicalHash`. |
| **Factory** | `MessageTemplateFactory` | Produces sanitized, channel-formatted email payloads with HTML-escaped variables & CRLF-stripped subjects. |
| **State Machine** | `OrderLifecycleStateMachine` | Enforces valid WooCommerce order status transitions and soft-delete reconciliation. |

## 3. Security & Compliance Controls

- **Webhook Verification:** `WooSyncUseCase.verifyWebhookSignature()` checks decoded buffer length before `crypto.timingSafeEqual` on the unparsed `rawBody` HMAC-SHA256 digest.
- **Same-Origin Cookie Auth & RBAC:** `apps/web/src/app/api/proxy/[...path]/route.ts` proxies browser requests same-origin, avoiding cross-origin CSRF; `JwtAuthGuard` & `RolesGuard` enforce `admin` vs `agent` roles; `/auth/login` is rate-limited.
- **XSS & Injection Defense:** `MessageTemplateFactory` escapes template variables and sanitizes HTML via `sanitize-html`; the Communication Log UI renders emails inside `<iframe sandbox="" srcDoc={...} />`; CSV exports neutralize formula prefixes (`=`, `+`, `-`, `@`).
- **GDPR Deep Anonymization:** `CustomerUseCase.gdprDelete()` cancels pending `AutomationRun` jobs, redacts `Customer` PII with a unique non-routable email, scrubs `Note`, `CommunicationLog`, `AgentAuditLog`, and `WebhookInbox`/`OutboxEvent`/`DeadLetterEvent` payloads, and blocks sync/AI re-hydration via `anonymizedAt !== null`.
