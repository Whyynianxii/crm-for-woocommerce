import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  RawBodyRequest,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { SYNC_REPOSITORY, SyncRepository } from '../../../application/ports/repositories.port';
import { APP_CONFIG, AppConfig } from '../../../infrastructure/config/app-config';
import {
  UnauthorizedWebhookError,
  WooSyncUseCase,
} from '../../../application/use-cases/sync/woo-sync.use-case';
import { Public, Roles } from '../common/auth.guards';

@ApiTags('Sync & Webhooks')
@Controller('api/v1')
export class SyncAndWebhooksController {
  constructor(
    @Inject(WooSyncUseCase) private readonly syncUseCase: WooSyncUseCase,
    @Inject(SYNC_REPOSITORY) private readonly syncRepo: SyncRepository,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Post('webhooks/woocommerce')
  @HttpCode(200)
  async receiveWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-wc-webhook-signature') signature?: string,
    @Headers('x-wc-webhook-delivery-id') deliveryId?: string,
    @Headers('x-wc-webhook-topic') topic?: string,
    @Body() parsedBody?: Record<string, unknown>,
  ) {
    if (!req.rawBody) {
      throw new UnauthorizedWebhookError('Missing raw webhook body');
    }
    return this.syncUseCase.receiveWebhook({
      rawBody: req.rawBody,
      signatureHeader: signature,
      deliveryIdHeader: deliveryId,
      topicHeader: topic,
      parsedBody: parsedBody ?? {},
    });
  }

  @ApiBearerAuth()
  @Get('sync/status')
  async status() {
    const [customersCursor, ordersCursor, inbox, dlq] = await Promise.all([
      this.syncRepo.getCursor(this.config.storeId, 'customers'),
      this.syncRepo.getCursor(this.config.storeId, 'orders'),
      this.syncRepo.listWebhookInbox(25),
      this.syncRepo.listDeadLetters(),
    ]);
    return {
      cursors: { customers: customersCursor, orders: ordersCursor },
      recentWebhooks: inbox,
      openDeadLettersCount: dlq.filter((d) => d.status === 'OPEN').length,
    };
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Post('sync/backfill')
  @HttpCode(200)
  backfill() {
    return this.syncUseCase.runBackfill();
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Post('sync/reconcile')
  @HttpCode(200)
  reconcile() {
    return this.syncUseCase.runReconciliation();
  }

  @ApiBearerAuth()
  @Get('sync/dlq')
  listDlq() {
    return this.syncRepo.listDeadLetters();
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Post('sync/dlq/:id/replay')
  @HttpCode(200)
  replayDlq(@Param('id') id: string) {
    return this.syncUseCase.replayDeadLetter(id);
  }
}
