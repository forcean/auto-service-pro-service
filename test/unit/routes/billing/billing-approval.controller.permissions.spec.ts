import { PERMISSIONS_KEY } from 'src/common/permission/permission.decorator';
import { BillingApprovalController } from 'src/routes/billing/billing-approval.controller';

describe('BillingApprovalController permissions (D16)', () => {
  it.each([
    ['list', 'view:invoices'],
    ['approve', 'approve:billing-request'],
    ['reject', 'approve:billing-request'],
  ] as const)('%s requires %s', (method, permission) => {
    const permissions: unknown = Reflect.getMetadata(
      PERMISSIONS_KEY,
      BillingApprovalController.prototype[method],
    );
    expect(permissions).toEqual([permission]);
  });
});
