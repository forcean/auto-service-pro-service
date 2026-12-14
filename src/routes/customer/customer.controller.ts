import { AuditRead } from 'src/common/audit/audit-read.decorator';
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
import { CustomerService } from './services/customer.service';
import {
  CreateCustomerDto,
  CustomerListQueryDto,
  UpdateCustomerDto,
} from './dtos/customer.dto';
import { ParseObjectIdPipe } from 'src/common/pipes/parse-object-id.pipe';

@Controller('customers')
@UseGuards(PermissionsGuard)
@UseInterceptors(ResponseInterceptor)
export class CustomerController {
  constructor(private readonly customerService: CustomerService) {}

  @Get()
  @ResponseResultCode('2000')
  @ResponseMessage('Get customers successful')
  async list(
    @Query() query: CustomerListQueryDto,
    @Req() { authUser }: Request,
  ) {
    this.ensureAuthenticated(authUser);
    const result = await this.customerService.list(query, authUser.role);
    return sanitizeCustomerDataForRole(result, authUser.role);
  }

  @Post()
  @ResponseResultCode('2001')
  @ResponseMessage('Create customer successful')
  async create(@Body() dto: CreateCustomerDto, @Req() { authUser }: Request) {
    this.ensureAuthenticated(authUser);
    const result = await this.customerService.create(dto, authUser!);
    return sanitizeCustomerDataForRole(result, authUser!.role);
  }

  @Get(':customerId')
  @AuditRead()
  @ResponseResultCode('2000')
  @ResponseMessage('Get customer successful')
  async get(
    @Param('customerId', ParseObjectIdPipe) customerId: string,
    @Req() { authUser }: Request,
  ) {
    this.ensureAuthenticated(authUser);
    const customer = await this.customerService.get(customerId);
    if (!customer) throw new BusinessException('4040', 'Customer not found');
    return sanitizeCustomerDataForRole(customer, authUser!.role);
  }

  @Patch(':customerId')
  @Permissions('update:customer-crm')
  @ResponseResultCode('2000')
  @ResponseMessage('Update customer successful')
  async update(
    @Param('customerId', ParseObjectIdPipe) customerId: string,
    @Body() dto: UpdateCustomerDto,
    @Req() { authUser }: Request,
  ) {
    this.ensureAuthenticated(authUser);
    const result = await this.customerService.update(
      customerId,
      dto,
      authUser!,
    );
    return sanitizeCustomerDataForRole(result, authUser!.role);
  }

  private ensureAuthenticated(authUser: Request['authUser']): asserts authUser {
    if (!authUser) throw new BusinessException('4013', 'No auth user found');
  }
}
