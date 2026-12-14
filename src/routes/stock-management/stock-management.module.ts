import { Module } from '@nestjs/common';
import { RepositoryModule } from 'src/repository/repository.module';
import { StockManagementController } from './stock-management.controller';
import { StockManagementService } from './services/stock-management.service';
import { AccountingModule } from '../accounting/accounting.module';
import { StockCountController } from './stock-count.controller';
import { StockCountService } from './services/stock-count.service';
import { DocumentNoService } from 'src/common/services/document-no.service';

@Module({
  imports: [RepositoryModule, AccountingModule],
  controllers: [StockManagementController, StockCountController],
  providers: [StockManagementService, StockCountService, DocumentNoService],
  exports: [StockManagementService],
})
export class StockManagementModule {}
