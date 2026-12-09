import { Module } from '@nestjs/common';
import { PlatformAdminController } from './platform-admin.controller';
import { AuditLogModule } from 'src/common/audit/audit-log.module';

@Module({ imports: [AuditLogModule], controllers: [PlatformAdminController] })
export class PlatformAdminModule {}
