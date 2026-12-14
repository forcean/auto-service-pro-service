import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';

import { BusinessException } from 'src/common/exceptions/business.exception';
import { sanitizeCustomerDataForRole } from 'src/common/privacy/customer-data.util';
import { Permissions } from 'src/common/permission/permission.decorator';
import { PermissionsGuard } from 'src/common/permission/permission.guard';
import {
  ResponseMessage,
  ResponseResultCode,
} from 'src/common/response/response.decorator';
import { ResponseInterceptor } from 'src/common/response/response.interceptor';
import { AppointmentService } from './services/appointment.service';
import {
  CreateAppointmentDto,
  GetAppointmentsDto,
  UpdateAppointmentDto,
} from './dtos/appointment.dto';
import { CreateWorkOrderDto } from '../work-order/dtos/work-order.dto';
import { EUserRole } from 'src/common/dto/roles.enum';

const APPOINTMENT_VIEW_ROLES: ReadonlySet<EUserRole> = new Set([
  EUserRole.SystemOwner,
  EUserRole.Admin,
  EUserRole.Manager,
  EUserRole.Accountant,
  EUserRole.Sale,
  EUserRole.StockController,
  EUserRole.Mechanic,
]);
const APPOINTMENT_OPERATION_ROLES: ReadonlySet<EUserRole> = new Set([
  EUserRole.SystemOwner,
  EUserRole.Admin,
  EUserRole.Manager,
  EUserRole.Sale,
]);

@Controller('appointments')
@UseGuards(PermissionsGuard)
@UseInterceptors(ResponseInterceptor)
export class AppointmentController {
  constructor(private readonly appointmentService: AppointmentService) {}

  @Get()
  @ResponseResultCode('2000')
  @ResponseMessage('Get appointments successful')
  async getAppointments(
    @Query() query: GetAppointmentsDto,
    @Req() { authUser }: Request,
  ) {
    this.ensureAppointmentViewer(authUser);
    const appointments = await this.appointmentService.getAppointments(query);
    return this.hideAppointmentPhones(appointments, authUser.role);
  }

  @Get(':appointmentId')
  @ResponseResultCode('2000')
  @ResponseMessage('Get appointment successful')
  async getAppointment(
    @Param('appointmentId') appointmentId: string,
    @Req() { authUser }: Request,
  ) {
    this.ensureAppointmentViewer(authUser);
    const appointment =
      await this.appointmentService.getAppointmentById(appointmentId);
    return this.hideAppointmentPhones(appointment, authUser.role);
  }

  @Post()
  @ResponseResultCode('2001')
  @ResponseMessage('Create appointment successful')
  async create(
    @Body() dto: CreateAppointmentDto,
    @Req() { authUser }: Request,
  ) {
    this.ensureAppointmentOperator(authUser);
    return this.appointmentService.create(dto, authUser!);
  }

  @Patch(':appointmentId')
  @ResponseResultCode('2000')
  @ResponseMessage('Update appointment successful')
  async update(
    @Param('appointmentId') appointmentId: string,
    @Body() dto: UpdateAppointmentDto,
    @Req() { authUser }: Request,
  ) {
    this.ensureAppointmentOperator(authUser);
    return this.appointmentService.update(appointmentId, dto, authUser!);
  }

  @Post(':appointmentId/check-in')
  @ResponseResultCode('2000')
  @ResponseMessage('Check in appointment successful')
  async checkIn(
    @Param('appointmentId') appointmentId: string,
    @Req() { authUser }: Request,
  ) {
    this.ensureAppointmentOperator(authUser);
    return this.appointmentService.checkIn(appointmentId, authUser!);
  }

  @Post(':appointmentId/work-order')
  @Permissions('create:work-order')
  @ResponseResultCode('2001')
  @ResponseMessage('Create work order from appointment successful')
  async createWorkOrder(
    @Param('appointmentId') appointmentId: string,
    @Body() dto: CreateWorkOrderDto,
    @Req() { authUser }: Request,
  ) {
    this.ensureAuthenticated(authUser);
    return this.appointmentService.createWorkOrder(
      appointmentId,
      dto,
      authUser!,
    );
  }

  @Post(':appointmentId/complete-pickup')
  @Permissions('update:work-order')
  @ResponseResultCode('2000')
  @ResponseMessage('Vehicle pickup completed successfully')
  async completePickup(
    @Param('appointmentId') appointmentId: string,
    @Req() { authUser }: Request,
  ) {
    this.ensureAuthenticated(authUser);
    return this.appointmentService.completePickup(appointmentId, authUser!);
  }

  private ensureAppointmentViewer(
    authUser: Request['authUser'],
  ): asserts authUser {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    if (!APPOINTMENT_VIEW_ROLES.has(authUser.role)) {
      throw new BusinessException(
        '4030',
        'Role is not allowed to read appointments',
      );
    }
  }

  private hideAppointmentPhones<T>(value: T, role: string): T {
    return sanitizeCustomerDataForRole(value, role);
  }

  private ensureAppointmentOperator(
    authUser: Request['authUser'],
  ): asserts authUser {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    if (!APPOINTMENT_OPERATION_ROLES.has(authUser.role)) {
      throw new BusinessException(
        '4030',
        'Role is not allowed to manage appointments',
      );
    }
  }

  private ensureAuthenticated(authUser: Request['authUser']): asserts authUser {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
  }
}
