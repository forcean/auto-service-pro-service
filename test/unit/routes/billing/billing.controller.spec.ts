import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
jest.mock('src/routes/billing/services/billing.service', () => ({
  BillingService: class BillingService {},
}));
import { PermissionsGuard } from 'src/common/permission/permission.guard';
import { BillingController } from 'src/routes/billing/billing.controller';

describe('BillingController prepayment refunds', () => {
  it('rejects unauthenticated callers on the refund route', () => {
    const guard = new PermissionsGuard(new Reflector());
    const context = {
      getHandler: () => BillingController.prototype.refundWorkOrderPrepayment,
      getClass: () => BillingController,
      switchToHttp: () => ({ getRequest: () => ({}) }),
    } as unknown as ExecutionContext;

    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('rejects unauthenticated callers on the customer-credit transfer route', () => {
    const guard = new PermissionsGuard(new Reflector());
    const context = {
      getHandler: () =>
        BillingController.prototype.carryPrepaymentToCustomerCredit,
      getClass: () => BillingController,
      switchToHttp: () => ({ getRequest: () => ({}) }),
    } as unknown as ExecutionContext;

    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });
});
