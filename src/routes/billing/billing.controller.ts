import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { PermissionsGuard } from 'src/common/permission/permission.guard';
import { Permissions } from 'src/common/permission/permission.decorator';
import { ResponseInterceptor } from 'src/common/response/response.interceptor';
import {
  ResponseMessage,
  ResponseResultCode,
} from 'src/common/response/response.decorator';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { BillingService } from './services/billing.service';
import { BillingApprovalService } from './services/billing-approval.service';
import {
  CreatePaymentDto,
  CreateCustomerCreditTransferDto,
  CreateRefundDto,
  CreateWorkOrderPaymentDto,
  InvoiceListQueryDto,
  VoidInvoiceDto,
} from './dtos/billing.dto';
import {
  ParseSortPipe,
  SORTABLE_FIELDS,
} from 'src/common/pipes/parse-sort.pipe';
import type { SortCriterial } from 'src/common/pipes/parse-sort.pipe';
import { ParseObjectIdPipe } from 'src/common/pipes/parse-object-id.pipe';

@Controller('billing/invoices')
@UseGuards(PermissionsGuard)
export class BillingController {
  constructor(
    private readonly billingService: BillingService,
    private readonly billingApprovalService: BillingApprovalService,
  ) {}

  @Post('from-work-order/:workOrderId')
  @Permissions('create:invoice')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Create invoice successful')
  create(
    @Param('workOrderId', ParseObjectIdPipe) workOrderId: string,
    @Req() req: Request,
  ) {
    if (!req.authUser)
      throw new BusinessException('4013', 'No auth user found');
    return this.billingService.createInvoice(workOrderId, req.authUser);
  }

  @Get()
  @Permissions('view:invoices')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  list(
    @Query() query: InvoiceListQueryDto,
    @Query('sort', new ParseSortPipe(SORTABLE_FIELDS.invoices))
    sortBy: SortCriterial,
  ) {
    return this.billingService.listInvoices(query, sortBy);
  }

  @Get('summary')
  @Permissions('view:invoices')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  summary() {
    return this.billingService.getSummary();
  }

  @Get('ready-work-orders')
  @Permissions('view:invoices')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  readyWorkOrders() {
    return this.billingService.getReadyToInvoiceWorkOrders();
  }

  @Get('work-orders/:workOrderNo/prepayments')
  @Permissions('view:invoices')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  getWorkOrderPayments(@Param('workOrderNo') workOrderNo: string) {
    return this.billingService.getWorkOrderPayments(workOrderNo);
  }

  @Post('work-orders/:workOrderNo/prepayments')
  @Permissions('create:payment')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Record work order payment successful')
  recordWorkOrderPayment(
    @Param('workOrderNo') workOrderNo: string,
    @Body() dto: CreateWorkOrderPaymentDto,
    @Req() req: Request,
  ) {
    if (!req.authUser)
      throw new BusinessException('4013', 'No auth user found');
    return this.billingService.recordWorkOrderPayment(
      workOrderNo,
      dto,
      req.authUser,
    );
  }

  @Post('work-orders/:workOrderNo/prepayments/:paymentNo/customer-credits')
  @Permissions('create:payment')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Customer credit transfer successful')
  carryPrepaymentToCustomerCredit(
    @Param('workOrderNo') workOrderNo: string,
    @Param('paymentNo') paymentNo: string,
    @Body() dto: CreateCustomerCreditTransferDto,
    @Req() req: Request,
  ) {
    if (!req.authUser)
      throw new BusinessException('4013', 'No auth user found');
    return this.billingService.carryWorkOrderPrepaymentToCustomerCredit(
      workOrderNo,
      paymentNo,
      dto,
      req.authUser,
    );
  }

  @Post('work-orders/:workOrderNo/prepayments/:paymentNo/refunds')
  @Permissions('create:refund')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Prepayment refund requested; awaiting approval')
  refundWorkOrderPrepayment(
    @Param('workOrderNo') workOrderNo: string,
    @Param('paymentNo') paymentNo: string,
    @Body() dto: CreateRefundDto,
    @Req() req: Request,
  ) {
    if (!req.authUser)
      throw new BusinessException('4013', 'No auth user found');
    return this.billingApprovalService.requestPrepaymentRefund(
      workOrderNo,
      paymentNo,
      dto,
      req.authUser,
    );
  }

  @Get(':id')
  @Permissions('view:invoices')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  get(@Param('id', ParseObjectIdPipe) id: string) {
    return this.billingService.getInvoice(id);
  }

  @Post(':id/payments')
  @Permissions('create:payment')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Receive payment successful')
  pay(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: CreatePaymentDto,
    @Req() req: Request,
  ) {
    if (!req.authUser)
      throw new BusinessException('4013', 'No auth user found');
    return this.billingService.receivePayment(id, dto, req.authUser);
  }

  @Patch(':id/void')
  @Permissions('void:invoice')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Invoice void requested; awaiting approval')
  void(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: VoidInvoiceDto,
    @Req() req: Request,
  ) {
    if (!req.authUser)
      throw new BusinessException('4013', 'No auth user found');
    return this.billingApprovalService.requestVoid(id, dto, req.authUser);
  }

  @Post(':id/refunds')
  @Permissions('create:refund')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Refund requested; awaiting approval')
  refund(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: CreateRefundDto,
    @Req() req: Request,
  ) {
    if (!req.authUser)
      throw new BusinessException('4013', 'No auth user found');
    return this.billingApprovalService.requestInvoiceRefund(
      id,
      dto,
      req.authUser,
    );
  }

  @Get(':id/receipt')
  @Permissions('view:invoices')
  getReceipt(@Param('id', ParseObjectIdPipe) id: string) {
    return this.billingService.getReceipt(id);
  }

  @Get(':id/receipt/print')
  @Permissions('view:invoices')
  async printReceipt(
    @Param('id', ParseObjectIdPipe) id: string,
    @Query('size') size: string | undefined,
    @Res() response: Response,
  ) {
    response
      .type('html')
      .send(await this.billingService.getPrintableReceipt(id, size));
  }

  @Get(':id/audit-events')
  @Permissions('view:invoices')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  getAuditEvents(@Param('id', ParseObjectIdPipe) id: string) {
    return this.billingService.getAuditEvents(id);
  }

  @Get(':id/print')
  @Permissions('view:invoices')
  async printInvoice(
    @Param('id', ParseObjectIdPipe) id: string,
    @Res() response: Response,
  ) {
    response
      .type('html')
      .send(await this.billingService.getPrintableInvoice(id));
  }

  @Get(':id/service-history')
  @Permissions('view:invoices')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  getServiceHistory(@Param('id', ParseObjectIdPipe) id: string) {
    return this.billingService.getServiceHistory(id);
  }
}
