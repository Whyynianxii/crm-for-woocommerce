import { Body, Controller, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CreateShipmentSchema, OrderStatusSchema, UpdateOrderStatusSchema } from '@crm/shared';
import { z } from 'zod';
import { OrderUseCase } from '../../../application/use-cases/orders/order.use-case';

const OrderPagingSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

@ApiTags('Orders')
@ApiBearerAuth()
@Controller('api/v1/orders')
export class OrdersController {
  constructor(@Inject(OrderUseCase) private readonly orderUseCase: OrderUseCase) {}

  @Get()
  list(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('customerId') customerId?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    const parsedStatus = status ? OrderStatusSchema.parse(status) : undefined;
    const paging = OrderPagingSchema.parse({ page, pageSize });
    return this.orderUseCase.list({
      search,
      status: parsedStatus,
      customerId,
      page: paging.page,
      pageSize: paging.pageSize,
    });
  }

  @Get(':id')
  getOne(@Param('id') id: string) {
    return this.orderUseCase.getDetail(id);
  }

  @Patch(':id/status')
  updateStatus(@Param('id') id: string, @Body() body: unknown) {
    const input = UpdateOrderStatusSchema.parse(body);
    return this.orderUseCase.updateStatus(id, input.status, input.pushToWoo);
  }

  @Post(':id/shipments')
  addShipment(@Param('id') id: string, @Body() body: unknown) {
    const input = CreateShipmentSchema.parse(body);
    return this.orderUseCase.addShipment(id, input);
  }
}
