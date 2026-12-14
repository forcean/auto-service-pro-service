import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';
import { PermissionsGuard } from 'src/common/permission/permission.guard';
import { Permissions } from 'src/common/permission/permission.decorator';
import { ResponseInterceptor } from 'src/common/response/response.interceptor';
import {
  ResponseMessage,
  ResponseResultCode,
} from 'src/common/response/response.decorator';
import { BusinessException } from 'src/common/exceptions/business.exception';
import type { AuthUser } from 'src/types/user.type';
import { BillingApprovalService } from './services/billing-approval.service';
import { APPROVE_BILLING_REQUEST_PERMISSION } from './constants/billing-permissions.constant';
import {
  ApproveBillingRequestDto,
  BillingApprovalListQueryDto,
  RejectBillingRequestDto,
} from './dtos/billing.dto';

/**
 * Second-person approval of invoice voids and refunds (F-063). Deciding needs
 * approve:billing-request (SO, ADM, MNG, D16); the service also refuses the
 * requester.
 */
@Controller('billing/approval-requests')
@UseGuards(PermissionsGuard)
@UseInterceptors(ResponseInterceptor)
export class BillingApprovalController {
  constructor(private readonly approvalService: BillingApprovalService) {}

  @Get()
  @Permissions('view:invoices')
  @ResponseResultCode('2000')
  list(@Query() query: BillingApprovalListQueryDto) {
    return this.approvalService.list(query);
  }

  @Post(':id/approve')
  @Permissions(APPROVE_BILLING_REQUEST_PERMISSION)
  @ResponseResultCode('2000')
  @ResponseMessage('Request approved')
  approve(
    @Param('id') id: string,
    @Body() dto: ApproveBillingRequestDto,
    @Req() req: Request,
  ) {
    return this.approvalService.approve(id, dto, this.requireUser(req));
  }

  @Post(':id/reject')
  @Permissions(APPROVE_BILLING_REQUEST_PERMISSION)
  @ResponseResultCode('2000')
  @ResponseMessage('Request rejected')
  reject(
    @Param('id') id: string,
    @Body() dto: RejectBillingRequestDto,
    @Req() req: Request,
  ) {
    return this.approvalService.reject(id, dto, this.requireUser(req));
  }

  private requireUser(req: Request): AuthUser {
    if (!req.authUser) {
      throw new BusinessException('4013', 'No auth user found');
    }
    return req.authUser;
  }
}
