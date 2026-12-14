import { Module } from '@nestjs/common';
import { RepositoryModule } from 'src/repository/repository.module';
import { AccountingController } from './accounting.controller';
import { AccountingService } from './services/accounting.service';
import { DocumentNoService } from 'src/common/services/document-no.service';

@Module({
  imports: [RepositoryModule],
  controllers: [AccountingController],
  providers: [AccountingService, DocumentNoService],
  exports: [AccountingService],
})
export class AccountingModule {}
