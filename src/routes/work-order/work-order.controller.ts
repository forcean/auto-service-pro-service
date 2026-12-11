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
import { WorkOrderService } from './services/work-order.service';
import { PermissionsGuard } from 'src/common/permission/permission.guard';
import { Permissions } from 'src/common/permission/permission.decorator';
import { ResponseInterceptor } from 'src/common/response/response.interceptor';
import {
  ResponseMessage,
  ResponseResultCode,
} from 'src/common/response/response.decorator';
import type { Request } from 'express';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { sanitizeCustomerDataForRole } from 'src/common/privacy/customer-data.util';
import {
  CreateWorkOrderDto,
  GetWorkOrdersWithPaginationDto,
  UpdateWorkOrderDto,
  UpdateWorkOrderStatusDto,
  RecordCustomerContactDto,
} from './dtos/work-order.dto';
import { ParseSortPipe } from 'src/common/pipes/parse-sort.pipe';
import type { SortCriterial } from 'src/common/pipes/parse-sort.pipe';
import { EUserRole } from 'src/common/dto/roles.enum';

@Controller('work-order')
export class WorkOrderController {
  constructor(private readonly workOrderService: WorkOrderService) {}

  @Post()
  @UseGuards(PermissionsGuard)
  @Permissions('create:work-order')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2001')
  @ResponseMessage('Create work order successful')
  async createWorkOrder(
    @Body() data: CreateWorkOrderDto,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    return this.workOrderService.createWorkOrder(data, authUser);
  }

  @Patch('/:workOrderNo/')
  @UseGuards(PermissionsGuard)
  @Permissions('update:work-order')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Update work order successful')
  async updateWorkOrder(
    @Body() data: UpdateWorkOrderDto,
    @Req() { authUser }: Request,
    @Param('workOrderNo') workOrderNo: string,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    return this.workOrderService.updateWorkOrder(workOrderNo, data, authUser);
  }

  @Patch('/:workOrderNo/status')
  @UseGuards(PermissionsGuard)
  @Permissions('update:work-order')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Update status work order successful')
  async updateWorkOrderStatus(
    @Body() dto: UpdateWorkOrderStatusDto,
    @Req() { authUser }: Request,
    @Param('workOrderNo') workOrderNo: string,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    return this.workOrderService.updateStatus(
      workOrderNo,
      dto.status,
      authUser,
    );
  }

  @Post('/:workOrderNo/customer-contact')
  @UseGuards(PermissionsGuard)
  @Permissions('update:work-order')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Customer phone contact recorded successfully')
  async recordCustomerContact(
    @Param('workOrderNo') workOrderNo: string,
    @Body() dto: RecordCustomerContactDto,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    return this.workOrderService.recordCustomerContact(
      workOrderNo,
      authUser,
      dto.note,
    );
  }

  @Post('/:workOrderNo/delete')
  @UseGuards(PermissionsGuard)
  @Permissions('delete:work-order')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Delete work order successful')
  async deleteWorkOrder(
    @Req() { authUser }: Request,
    @Param('workOrderNo') workOrderNo: string,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    return this.workOrderService.deleteWorkOrder(workOrderNo, authUser);
  }

  @Post('/:workOrderNo/close')
  @UseGuards(PermissionsGuard)
  @Permissions('update:work-order')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Close work order successful')
  async closeWorkOrder(
    @Req() { authUser }: Request,
    @Param('workOrderNo') workOrderNo: string,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    return this.workOrderService.closeWorkOrder(workOrderNo, authUser);
  }

  @Get()
  @UseGuards(PermissionsGuard)
  @Permissions('view:work-orders')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('get list work order successful')
  async getListWorkOrder(
    @Query() query: GetWorkOrdersWithPaginationDto,
    @Query('sort', ParseSortPipe) sortBy: SortCriterial,
    @Req() { authUser }: Request,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    const result = await this.workOrderService.getWorkOrdersWithPagination(
      query,
      sortBy,
      authUser,
    );
    if (authUser.role === EUserRole.StockController) {
      return sanitizeCustomerDataForRole(
        {
          ...result,
          data: result.data.map((order) => this.stockWorkOrderView(order)),
        },
        authUser.role,
      );
    }
    if (authUser.role === EUserRole.Mechanic) {
      return sanitizeCustomerDataForRole(
        {
          ...result,
          data: result.data.map((order) => this.mechanicWorkOrderView(order)),
        },
        authUser.role,
      );
    }
    return sanitizeCustomerDataForRole(result, authUser.role);
  }

  @Get('/:workOrderNo')
  @UseGuards(PermissionsGuard)
  @Permissions('view:work-orders')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  @ResponseMessage('Get work order successful')
  async getWorkOrderByNo(
    @Req() { authUser }: Request,
    @Param('workOrderNo') workOrderNo: string,
  ) {
    if (!authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }

    const order = await this.workOrderService.getWorkOrderForUser(
      workOrderNo,
      authUser,
    );
    if (authUser.role === EUserRole.StockController) {
      return sanitizeCustomerDataForRole(
        this.stockWorkOrderView(order),
        authUser.role,
      );
    }
    if (authUser.role === EUserRole.Mechanic) {
      return sanitizeCustomerDataForRole(
        this.mechanicWorkOrderView(order),
        authUser.role,
      );
    }
    return sanitizeCustomerDataForRole(order, authUser.role);
  }

  private mechanicWorkOrderView(order: Record<string, unknown>) {
    const { vehicle: rawVehicle, vehicleId: _vehicleId, ...safeOrder } = order;
    const raw = rawVehicle ?? order.vehicleId;
    const vehicle =
      raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    return {
      ...safeOrder,
      vehicle: vehicle
        ? {
            _id: vehicle._id,
            firstname: vehicle.firstname,
            lastname: vehicle.lastname,
            billingName: vehicle.billingName,
            licensePlate: vehicle.licensePlate,
            province: vehicle.province,
            vin: vehicle.vin,
            vehicle: vehicle.vehicle,
            engine_no: vehicle.engine_no,
            color: vehicle.color,
            mileage: vehicle.mileage,
            registrationDt: vehicle.registrationDt,
          }
        : undefined,
    };
  }

  private stockWorkOrderView(order: {
    _id?: unknown;
    workOrderNo: string;
    status?: unknown;
    workOrderType?: unknown;
    checkInDate?: unknown;
    expectedFinishDate?: unknown;
    progress?: unknown;
    taskSummary?: unknown;
    vehicle?: unknown;
    vehicleId?: unknown;
  }) {
    const rawVehicle = order.vehicle ?? order.vehicleId;
    const vehicle =
      rawVehicle && typeof rawVehicle === 'object'
        ? (rawVehicle as Record<string, unknown>)
        : null;
    const vehicleView = vehicle
      ? {
          _id: vehicle._id,
          firstname: vehicle.firstname,
          lastname: vehicle.lastname,
          billingName: vehicle.billingName,
          licensePlate: vehicle.licensePlate,
          province: vehicle.province,
          vin: vehicle.vin,
          vehicle: vehicle.vehicle,
        }
      : undefined;
    return {
      _id: order._id,
      workOrderNo: order.workOrderNo,
      status: order.status,
      workOrderType: order.workOrderType,
      checkInDate: order.checkInDate,
      expectedFinishDate: order.expectedFinishDate,
      progress: order.progress,
      taskSummary: order.taskSummary,
      vehicle: vehicleView,
    };
  }
}
