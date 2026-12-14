import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';
import { ResponseInterceptor } from 'src/common/response/response.interceptor';
import {
  ResponseMessage,
  ResponseResultCode,
} from 'src/common/response/response.decorator';
import {
  CreatePurchaseOrderDto,
  CreateSupplierDto,
  PayPurchaseOrderDto,
  PurchaseOrderListQueryDto,
  AllocatablePurchaseOrderIssuesQueryDto,
  ReceivePurchaseOrderDto,
  RejectPurchaseOrderDto,
} from './dtos/purchase-order.dto';
import { PurchaseOrderService } from './services/purchase-order.service';

@Controller('purchase-orders')
@UseInterceptors(ResponseInterceptor)
@ResponseResultCode('2000')
export class PurchaseOrderController {
  constructor(private readonly service: PurchaseOrderService) {}

  @Post('suppliers')
  @ResponseMessage('Supplier created')
  createSupplier(@Body() dto: CreateSupplierDto, @Req() req: Request) {
    return this.service.createSupplier(dto, req.authUser!);
  }

  @Get('suppliers')
  listSuppliers(@Req() req: Request) {
    return this.service.listSuppliers(req.authUser!);
  }

  @Post()
  @ResponseMessage('Purchase order created')
  create(@Body() dto: CreatePurchaseOrderDto, @Req() req: Request) {
    return this.service.createOrder(dto, req.authUser!);
  }

  @Get()
  list(@Query() query: PurchaseOrderListQueryDto, @Req() req: Request) {
    return this.service.listOrders(req.authUser!, query);
  }

  @Get('lead-time')
  @ResponseMessage('Supplier lead time report loaded')
  leadTime(@Req() req: Request) {
    return this.service.getLeadTimeReport(req.authUser!);
  }

  @Get('incoming-by-product')
  @ResponseMessage('Incoming purchase order quantities loaded')
  incomingByProduct(@Req() req: Request) {
    return this.service.incomingByProduct(req.authUser!);
  }

  @Get('allocatable-issues')
  @ResponseMessage('Allocatable part issues loaded')
  allocatableIssues(
    @Query() query: AllocatablePurchaseOrderIssuesQueryDto,
    @Req() req: Request,
  ) {
    return this.service.allocatableIssues(query.productId, req.authUser!);
  }

  @Get(':poNo')
  get(@Param('poNo') poNo: string, @Req() req: Request) {
    return this.service.getOrder(poNo, req.authUser!);
  }

  @Post(':poNo/approve')
  approve(@Param('poNo') poNo: string, @Req() req: Request) {
    return this.service.approve(poNo, req.authUser!);
  }

  @Post(':poNo/reject')
  reject(
    @Param('poNo') poNo: string,
    @Body() dto: RejectPurchaseOrderDto,
    @Req() req: Request,
  ) {
    return this.service.reject(poNo, dto.reason, req.authUser!);
  }

  @Post(':poNo/receive')
  receive(
    @Param('poNo') poNo: string,
    @Body() dto: ReceivePurchaseOrderDto,
    @Req() req: Request,
  ) {
    return this.service.receive(poNo, dto, req.authUser!);
  }

  @Post(':poNo/payments')
  pay(
    @Param('poNo') poNo: string,
    @Body() dto: PayPurchaseOrderDto,
    @Req() req: Request,
  ) {
    return this.service.pay(poNo, dto, req.authUser!);
  }
}
