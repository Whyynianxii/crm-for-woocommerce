import crypto from 'node:crypto';
import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CreateAutomationSchema, CreateTemplateSchema, SendCommunicationSchema } from '@crm/shared';
import { z } from 'zod';
import {
  COMMUNICATION_REPOSITORY,
  CommunicationRepository,
} from '../../../application/ports/repositories.port';
import { AutomationEngineUseCase } from '../../../application/use-cases/comms/automation-engine.use-case';
import { NotFoundError } from '../../../application/use-cases/customers/customer.use-case';
import { APP_CONFIG, AppConfig } from '../../../infrastructure/config/app-config';
import { AuthTokenPayload } from '../../../infrastructure/auth/crypto-services';
import { CurrentUser, Public, Roles } from '../common/auth.guards';

const PatchDraftSchema = z.object({
  subject: z.string().min(2).max(200).optional(),
  bodyHtml: z.string().min(2).max(20000).optional(),
});

const PatchAutomationSchema = z.object({
  isActive: z.boolean().optional(),
  delayMinutes: z.number().int().min(0).max(525600).optional(),
});

@ApiTags('Templates, Automations & Communications')
@Controller('api/v1')
export class CommsController {
  constructor(
    @Inject(AutomationEngineUseCase) private readonly automationUseCase: AutomationEngineUseCase,
    @Inject(COMMUNICATION_REPOSITORY) private readonly commRepo: CommunicationRepository,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @ApiBearerAuth()
  @Get('templates')
  listTemplates() {
    return this.automationUseCase.listTemplates();
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Post('templates')
  createTemplate(@Body() body: unknown) {
    const input = CreateTemplateSchema.parse(body);
    return this.automationUseCase.saveTemplate(input);
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Patch('templates/:id')
  updateTemplate(@Param('id') id: string, @Body() body: unknown) {
    const input = CreateTemplateSchema.parse(body);
    return this.automationUseCase.saveTemplate({ id, ...input });
  }

  @ApiBearerAuth()
  @Get('automations')
  listAutomations() {
    return this.commRepo.listAutomationRules();
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Post('automations')
  createAutomation(@Body() body: unknown) {
    const input = CreateAutomationSchema.parse(body);
    return this.commRepo.saveAutomationRule({
      id: crypto.randomUUID(),
      name: input.name,
      triggerEvent: input.triggerEvent,
      conditionJson: input.conditionJson ?? null,
      delayMinutes: input.delayMinutes,
      templateId: input.templateId,
      isActive: input.isActive,
      createdAt: new Date(),
    });
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Post('automations/run-winback')
  @HttpCode(200)
  runWinback() {
    return this.automationUseCase.runWinbackSweep(this.config.storeId, 60);
  }

  @ApiBearerAuth()
  @Roles('admin')
  @Patch('automations/:id')
  async updateAutomation(@Param('id') id: string, @Body() body: unknown) {
    const existing = await this.commRepo.findAutomationRuleById(id);
    if (!existing) throw new NotFoundError(`Automation rule ${id} not found`);
    const patch = PatchAutomationSchema.parse(body);
    return this.commRepo.saveAutomationRule({
      ...existing,
      isActive: patch.isActive ?? existing.isActive,
      delayMinutes: patch.delayMinutes ?? existing.delayMinutes,
    });
  }

  @ApiBearerAuth()
  @Patch('communications/drafts/:id')
  updateDraft(@Param('id') id: string, @Body() body: unknown) {
    const patch = PatchDraftSchema.parse(body);
    return this.automationUseCase.updateDraft(id, patch);
  }

  @ApiBearerAuth()
  @Post('communications/send')
  @HttpCode(200)
  sendEmail(@Body() body: unknown, @CurrentUser() user: AuthTokenPayload) {
    const input = SendCommunicationSchema.parse(body);
    return this.automationUseCase.sendApprovedEmail({
      ...input,
      approvedByUserId: user.sub,
    });
  }

  // Read-only GET prevents email security scanners from mutating state on prefetch
  @Public()
  @Get('unsubscribe/:token')
  inspectUnsubscribe(@Param('token') token: string) {
    return this.automationUseCase.inspectUnsubscribeToken(token);
  }

  @Public()
  @Post('unsubscribe/:token')
  @HttpCode(200)
  executeUnsubscribe(@Param('token') token: string) {
    return this.automationUseCase.executeUnsubscribeToken(token);
  }
}
