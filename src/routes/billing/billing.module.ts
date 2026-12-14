import { Module } from '@nestjs/common';
import { RepositoryModule } from 'src/repository/repository.module';
import { DocumentNoService } from 'src/common/services/document-no.service';
import { WorkOrderModule } from '../work-order/work-order.module';
import { QuotationModule } from '../quotation/quotation.module';
import { TaskModule } from '../task/task.module';
import { BillingService } from './services/billing.service';
import { BillingController } from './billing.controller';
import { BillingPaymentController } from './billing-payment.controller';
import { AccountingModule } from '../accounting/accounting.module';
import { BillingApprovalService } from './services/billing-approval.service';
import { BillingApprovalController } from './billing-approval.controller';

@Module({
  imports: [
    RepositoryModule,
    WorkOrderModule,
    QuotationModule,
    TaskModule,
    AccountingModule,
  ],
  providers: [BillingService, BillingApprovalService, DocumentNoService],
  controllers: [
    BillingController,
    BillingPaymentController,
    BillingApprovalController,
  ],
  exports: [BillingService],
})
export class BillingModule {}
