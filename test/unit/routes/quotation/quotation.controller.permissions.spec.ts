import { PERMISSIONS_KEY } from 'src/common/permission/permission.decorator';
import { QuotationController } from 'src/routes/quotation/quotation.controller';

describe('QuotationController decision permissions (D15)', () => {
  it.each(['approveQuotation', 'rejectQuotation'] as const)(
    '%s requires approve:quotation',
    (method) => {
      const permissions: unknown = Reflect.getMetadata(
        PERMISSIONS_KEY,
        QuotationController.prototype[method],
      );
      expect(permissions).toEqual(['approve:quotation']);
    },
  );
});
