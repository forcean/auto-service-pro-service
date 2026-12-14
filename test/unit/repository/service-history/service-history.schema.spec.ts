import { ServiceHistorySchema } from 'src/repository/service-history/service-history.schema';

describe('ServiceHistorySchema', () => {
  it('allows completed warranty work orders without an invoice', () => {
    expect(ServiceHistorySchema.path('invoiceId')?.isRequired).not.toBe(true);
  });

  it('persists the technicians recorded at vehicle delivery', () => {
    expect(ServiceHistorySchema.path('mechanicNames')).toBeDefined();
  });
});
