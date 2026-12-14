import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';
import { ResponseInterceptor } from 'src/common/response/response.interceptor';
import { ResponseResultCode } from 'src/common/response/response.decorator';
import { AccountingService } from './services/accounting.service';
import {
  AccountingPeriodQueryDto,
  ActivateAccountingDto,
  CreateAccountDto,
  CreateExpenseVoucherDto,
  CreateJournalDto,
  ExpenseApprovalDto,
  ExpenseListQueryDto,
  PayExpenseDto,
  RejectExpenseDto,
  TaxInvoiceProfileDto,
} from './dtos/accounting.dto';

@Controller('accounting')
@UseInterceptors(ResponseInterceptor)
@ResponseResultCode('2000')
export class AccountingController {
  constructor(private readonly service: AccountingService) {}

  @Get('settings')
  settings(@Req() req: Request) {
    return this.service.settings(req.authUser!);
  }

  @Get('tax-invoice-profile')
  taxInvoiceProfile(@Req() req: Request) {
    return this.service.taxInvoiceProfile(req.authUser!);
  }

  @Put('tax-invoice-profile')
  saveTaxInvoiceProfile(
    @Body() dto: TaxInvoiceProfileDto,
    @Req() req: Request,
  ) {
    return this.service.saveTaxInvoiceProfile(dto, req.authUser!);
  }

  @Get('expenses')
  expenses(@Query() query: ExpenseListQueryDto, @Req() req: Request) {
    return this.service.expenses(req.authUser!, query);
  }

  @Post('expenses')
  createExpense(@Body() dto: CreateExpenseVoucherDto, @Req() req: Request) {
    return this.service.createExpense(dto, req.authUser!);
  }

  @Post('expenses/:id/approve')
  approveExpense(
    @Param('id') id: string,
    @Body() dto: ExpenseApprovalDto,
    @Req() req: Request,
  ) {
    return this.service.approveExpense(id, dto, req.authUser!);
  }

  @Post('expenses/:id/reject')
  rejectExpense(
    @Param('id') id: string,
    @Body() dto: RejectExpenseDto,
    @Req() req: Request,
  ) {
    return this.service.rejectExpense(id, dto, req.authUser!);
  }

  @Post('expenses/:id/payments')
  payExpense(
    @Param('id') id: string,
    @Body() dto: PayExpenseDto,
    @Req() req: Request,
  ) {
    return this.service.payExpense(id, dto, req.authUser!);
  }

  @Get('opening-stock')
  openingStock(@Req() req: Request) {
    return this.service.openingStock(req.authUser!);
  }

  @Get('inventory-reconciliation')
  inventoryReconciliation(@Req() req: Request) {
    return this.service.inventoryReconciliation(req.authUser!);
  }

  @Post('activate')
  activate(@Body() dto: ActivateAccountingDto, @Req() req: Request) {
    return this.service.activate(dto, req.authUser!);
  }

  @Get('accounts')
  accounts(@Req() req: Request) {
    return this.service.accounts(req.authUser!);
  }

  @Post('accounts')
  createAccount(@Body() dto: CreateAccountDto, @Req() req: Request) {
    return this.service.createAccount(dto, req.authUser!);
  }

  @Get('journals')
  journals(@Query('period') period: string | undefined, @Req() req: Request) {
    return this.service.entries(req.authUser!, period);
  }

  @Post('journals')
  postJournal(@Body() dto: CreateJournalDto, @Req() req: Request) {
    return this.service.postManual(dto, req.authUser!);
  }

  @Get('periods')
  periods(@Req() req: Request) {
    return this.service.periods(req.authUser!);
  }

  @Post('periods/:period/close')
  close(@Param('period') period: string, @Req() req: Request) {
    return this.service.closePeriod(period, req.authUser!);
  }

  @Get('trial-balance')
  trial(@Query() query: AccountingPeriodQueryDto, @Req() req: Request) {
    return this.service.trialBalance(query.period, req.authUser!);
  }

  @Get('income-statement')
  income(@Query() query: AccountingPeriodQueryDto, @Req() req: Request) {
    return this.service.incomeStatement(query.period, req.authUser!);
  }

  @Get('balance-sheet')
  balance(@Query() query: AccountingPeriodQueryDto, @Req() req: Request) {
    return this.service.balanceSheet(query.period, req.authUser!);
  }
}
