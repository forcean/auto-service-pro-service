import { AuditRead } from 'src/common/audit/audit-read.decorator';
import {
  Controller,
  Get,
  Param,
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
import { CustomerCrmListQueryDto } from './dtos/customer-crm.dto';
import { CustomerCrmService } from './services/customer-crm.service';

@Controller('crm/customers')
@UseGuards(PermissionsGuard)
@UseInterceptors(ResponseInterceptor)
export class CustomerCrmController {
  constructor(private readonly customerCrmService: CustomerCrmService) {}

  @Get()
  @Permissions('view:customer-crm')
  @ResponseResultCode('2000')
  @ResponseMessage('Get customer CRM successful')
  async getCustomers(
    @Query() query: CustomerCrmListQueryDto,
    @Req() { authUser }: Request,
  ) {
    this.ensureAuthenticated(authUser);
    const result = await this.customerCrmService.findCustomers(
      query,
      authUser.role,
    );
    return sanitizeCustomerDataForRole(result, authUser.role);
  }

  // Looked up by customer id so no phone number appears in URLs or access
  // logs (F-054). The route never matched phone numbers: they returned 404.
  @Get(':customerId')
  @AuditRead()
  @Permissions('view:customer-crm')
  @ResponseResultCode('2000')
  @ResponseMessage('Get customer profile successful')
  async getCustomer(
    @Param('customerId') customerId: string,
    @Req() { authUser }: Request,
  ) {
    this.ensureAuthenticated(authUser);
    const result = await this.customerCrmService.findCustomerDetail(customerId);
    return sanitizeCustomerDataForRole(result, authUser.role);
  }

  private ensureAuthenticated(authUser: Request['authUser']): asserts authUser {
    if (!authUser) throw new BusinessException('4013', 'No auth user found');
  }
}
