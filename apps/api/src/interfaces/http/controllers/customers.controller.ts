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
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CreateNoteSchema,
  MergeCustomersSchema,
  UpdateConsentSchema,
  UpdateCustomerSchema,
} from '@crm/shared';
import { Response } from 'express';
import { z } from 'zod';
import {
  COMMUNICATION_REPOSITORY,
  CUSTOMER_REPOSITORY,
  CommunicationRepository,
  CustomerRepository,
} from '../../../application/ports/repositories.port';
import { CustomerUseCase } from '../../../application/use-cases/customers/customer.use-case';
import { AuthTokenPayload } from '../../../infrastructure/auth/crypto-services';
import { CurrentUser, Roles } from '../common/auth.guards';

const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const CsvImportBodySchema = z.object({ csv: z.string().min(1) });
const CustomFieldDefSchema = z.object({
  key: z
    .string()
    .min(2)
    .max(50)
    .regex(/^[a-z0-9_]+$/),
  label: z.string().min(2).max(80),
  fieldType: z.enum(['text', 'number', 'boolean', 'select']),
  optionsJson: z.array(z.string()).nullable().optional(),
});

@ApiTags('Customers, Tags & Custom Fields')
@ApiBearerAuth()
@Controller('api/v1')
export class CustomersController {
  constructor(
    @Inject(CustomerUseCase) private readonly customerUseCase: CustomerUseCase,
    @Inject(CUSTOMER_REPOSITORY) private readonly customerRepo: CustomerRepository,
    @Inject(COMMUNICATION_REPOSITORY) private readonly commRepo: CommunicationRepository,
  ) {}

  @Get('customers')
  list(
    @Query('search') search?: string,
    @Query('rfmSegment') rfmSegment?: string,
    @Query('tag') tag?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const paging = PaginationQuerySchema.parse({ page, pageSize });
    return this.customerUseCase.list({
      search,
      rfmSegment,
      tag,
      page: paging.page,
      pageSize: paging.pageSize,
    });
  }

  // Static routes MUST appear before :id
  @Get('customers/duplicates')
  duplicates() {
    return this.customerUseCase.findDuplicates();
  }

  @Roles('admin')
  @Post('customers/merge')
  @HttpCode(200)
  merge(@Body() body: unknown) {
    const input = MergeCustomersSchema.parse(body);
    return this.customerUseCase.mergeCustomers(input.primaryCustomerId, input.secondaryCustomerId);
  }

  @Roles('admin')
  @Post('customers/import')
  importCsv(@Body() body: unknown) {
    const { csv } = CsvImportBodySchema.parse(body);
    return this.customerUseCase.importCsv(csv);
  }

  @Roles('admin')
  @Get('customers/export')
  async exportCsv(
    @Query('search') search: string | undefined,
    @Query('rfmSegment') rfmSegment: string | undefined,
    @Res() res: Response,
  ) {
    const csv = await this.customerUseCase.exportCsv({ search, rfmSegment });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="customers.csv"');
    res.send(csv);
  }

  @Get('customers/:id')
  getOne(@Param('id') id: string) {
    return this.customerUseCase.getCustomer360(id);
  }

  @Patch('customers/:id')
  update(@Param('id') id: string, @Body() body: unknown) {
    const input = UpdateCustomerSchema.parse(body);
    return this.customerUseCase.updateCustomer(id, input);
  }

  @Post('customers/:id/consent')
  updateConsent(
    @Param('id') id: string,
    @Body() body: unknown,
    @CurrentUser() user: AuthTokenPayload,
  ) {
    const input = UpdateConsentSchema.parse(body);
    return this.customerUseCase.updateConsent(id, user.sub, input.marketingConsent, input.source);
  }

  @Post('customers/:id/notes')
  addNote(@Param('id') id: string, @Body() body: unknown, @CurrentUser() user: AuthTokenPayload) {
    const input = CreateNoteSchema.parse(body);
    return this.customerUseCase.addNote(id, user.sub, input.body);
  }

  @Get('customers/:id/communications')
  listCommunications(@Param('id') id: string) {
    return this.commRepo.listCommunicationsByCustomer(id);
  }

  @Roles('admin')
  @Get('customers/:id/gdpr-export')
  gdprExport(@Param('id') id: string) {
    return this.customerUseCase.gdprExport(id);
  }

  @Roles('admin')
  @Post('customers/:id/gdpr-delete')
  @HttpCode(200)
  gdprDelete(@Param('id') id: string) {
    return this.customerUseCase.gdprDelete(id);
  }

  @Get('tags')
  listTags() {
    return this.customerRepo.listAllTags();
  }

  @Roles('admin')
  @Delete('tags/:id')
  async deleteTag(@Param('id') id: string) {
    await this.customerRepo.deleteTag(id);
    return { deleted: true };
  }

  @Get('custom-fields')
  listCustomFields() {
    return this.customerRepo.listCustomFieldDefinitions();
  }

  @Roles('admin')
  @Post('custom-fields')
  upsertCustomField(@Body() body: unknown) {
    const input = CustomFieldDefSchema.parse(body);
    return this.customerRepo.upsertCustomFieldDefinition({
      key: input.key,
      label: input.label,
      fieldType: input.fieldType,
      optionsJson: input.optionsJson ?? null,
    });
  }
}
