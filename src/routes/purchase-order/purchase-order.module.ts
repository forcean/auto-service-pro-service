import { Module } from '@nestjs/common';
import { DocumentNoService } from 'src/common/services/document-no.service';
import { RepositoryModule } from 'src/repository/repository.module';
import { StockManagementModule } from '../stock-management/stock-management.module';
import { PurchaseOrderController } from './purchase-order.controller';
import { PurchaseOrderService } from './services/purchase-order.service';
import { AccountingModule } from '../accounting/accounting.module';
import { PartIssueModule } from '../part-issue/part-issue.module';

@Module({
  imports: [
    RepositoryModule,
    StockManagementModule,
    AccountingModule,
    PartIssueModule,
  ],
  controllers: [PurchaseOrderController],
  providers: [PurchaseOrderService, DocumentNoService],
  exports: [PurchaseOrderService],
})
export class PurchaseOrderModule {}
