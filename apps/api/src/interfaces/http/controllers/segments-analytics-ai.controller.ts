import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CreateSegmentSchema, SegmentRuleAstSchema } from '@crm/shared';
import { z } from 'zod';
import { AiAgentsUseCase } from '../../../application/use-cases/ai/ai-agents.use-case';
import { AnalyticsUseCase } from '../../../application/use-cases/analytics/analytics.use-case';
import { SegmentUseCase } from '../../../application/use-cases/segments/segment.use-case';
import { AuthTokenPayload } from '../../../infrastructure/auth/crypto-services';
import { CurrentUser, Roles } from '../common/auth.guards';

const OutreachDraftBodySchema = z.object({ goal: z.string().max(400).optional() });
const SegmentParseBodySchema = z.object({ query: z.string().min(3).max(400) });
const AnalyticsRangeSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
const AuditLimitSchema = z.coerce.number().int().min(1).max(200).default(50);

@ApiTags('Segments, Analytics & Agentic AI')
@ApiBearerAuth()
@Controller('api/v1')
export class SegmentsAnalyticsAiController {
  constructor(
    @Inject(SegmentUseCase) private readonly segmentUseCase: SegmentUseCase,
    @Inject(AnalyticsUseCase) private readonly analyticsUseCase: AnalyticsUseCase,
    @Inject(AiAgentsUseCase) private readonly aiAgentsUseCase: AiAgentsUseCase,
  ) {}

  @Get('segments')
  listSegments() {
    return this.segmentUseCase.listSegments();
  }

  @Post('segments/preview')
  @HttpCode(200)
  previewSegment(@Body() body: unknown) {
    const rule = SegmentRuleAstSchema.parse(body);
    return this.segmentUseCase.previewRule(rule);
  }

  @Post('segments')
  createSegment(@Body() body: unknown) {
    const input = CreateSegmentSchema.parse(body);
    return this.segmentUseCase.createOrUpdateSegment(input);
  }

  @Patch('segments/:id')
  updateSegment(@Param('id') id: string, @Body() body: unknown) {
    const input = CreateSegmentSchema.parse(body);
    return this.segmentUseCase.createOrUpdateSegment({ id, ...input });
  }

  @Delete('segments/:id')
  async deleteSegment(@Param('id') id: string) {
    await this.segmentUseCase.deleteSegment(id);
    return { deleted: true };
  }

  @Get('segments/:id/customers')
  segmentCustomers(@Param('id') id: string) {
    return this.segmentUseCase.listCustomersForSegment(id);
  }

  @Get('analytics/overview')
  analyticsOverview(@Query('from') from?: string, @Query('to') to?: string) {
    const range = AnalyticsRangeSchema.parse({ from, to });
    return this.analyticsUseCase.getOverview(range);
  }

  @Post('ai/customers/:id/insights')
  @HttpCode(200)
  runInsights(@Param('id') id: string, @CurrentUser() user: AuthTokenPayload) {
    return this.aiAgentsUseCase.runCustomerInsightAgent(id, user.sub);
  }

  @Post('ai/customers/:id/outreach-draft')
  @HttpCode(200)
  runOutreach(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUser() user: AuthTokenPayload,
  ) {
    const { goal } = OutreachDraftBodySchema.parse(body ?? {});
    return this.aiAgentsUseCase.runOutreachAgent(id, user.sub, goal);
  }

  @Post('ai/segments/parse')
  @HttpCode(200)
  runSegmentParse(@Body() body: unknown, @CurrentUser() user: AuthTokenPayload) {
    const { query } = SegmentParseBodySchema.parse(body);
    return this.aiAgentsUseCase.runSegmentAgent(query, user.sub);
  }

  @Roles('admin')
  @Get('ai/audit-logs')
  listAuditLogs(@Query('limit') limit?: string) {
    return this.aiAgentsUseCase.listAuditLogs(AuditLimitSchema.parse(limit));
  }
}
