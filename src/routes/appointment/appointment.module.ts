import { Module } from '@nestjs/common';

import { RepositoryModule } from 'src/repository/repository.module';
import { WorkOrderModule } from '../work-order/work-order.module';
import { AppointmentController } from './appointment.controller';
import { AppointmentService } from './services/appointment.service';

@Module({
  imports: [RepositoryModule, WorkOrderModule],
  controllers: [AppointmentController],
  providers: [AppointmentService],
})
export class AppointmentModule {}
