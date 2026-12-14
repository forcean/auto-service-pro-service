import {
  canSearchCustomersByPhone,
  canViewVehicleDocuments,
  maskPhoneNumber,
  sanitizeCustomerDataForRole,
} from 'src/common/privacy/customer-data.util';

describe('sanitizeCustomerDataForRole (D8 PDPA)', () => {
  const record = {
    customerId: 'c-1',
    firstname: 'Somchai',
    lastname: 'Jaidee',
    customerName: 'Somchai Jaidee',
    phoneNumber: '081-234-5678',
    phoneNumberNormalized: '0812345678',
    taxId: '1234567890123',
    billingAddress: '1 Road, Bangkok',
    branchNo: '00000',
    billingName: 'Somchai Co.',
    licensePlate: '1กข1234',
    kpis: { totalSpent: 5000, totalVisits: 3 },
    workOrders: [{ workOrderNo: 'WO-1', invoice: { grandTotal: 1070 } }],
  };

  it.each(['SO', 'ADM', 'MNG', 'SAL'])('shows %s the full record', (role) => {
    expect(sanitizeCustomerDataForRole(record, role)).toBe(record);
  });

  it('shows ACC the last four phone digits and keeps tax and amounts', () => {
    const result = sanitizeCustomerDataForRole(record, 'ACC');

    expect(result.phoneNumber).toBe('xxx-xxx-5678');
    expect(result.phoneNumberNormalized).toBe('xxx-xxx-5678');
    expect(result.lastname).toBe('Jaidee');
    expect(result.taxId).toBe('1234567890123');
    expect(result.billingAddress).toBe('1 Road, Bangkok');
    expect(result.kpis.totalSpent).toBe(5000);
    expect(result.workOrders[0].invoice).toEqual({ grandTotal: 1070 });
  });

  it.each(['STC', 'MEC'])(
    'shows %s the first name and vehicle only',
    (role) => {
      const result = sanitizeCustomerDataForRole(record, role) as Record<
        string,
        unknown
      >;

      expect(result.firstname).toBe('Somchai');
      expect(result.customerName).toBe('Somchai');
      expect(result.licensePlate).toBe('1กข1234');
      for (const hidden of [
        'lastname',
        'phoneNumber',
        'phoneNumberNormalized',
        'taxId',
        'billingAddress',
        'branchNo',
        'billingName',
      ]) {
        expect(result).not.toHaveProperty(hidden);
      }
      expect(result.kpis).toEqual({ totalVisits: 3 });
      expect(result.workOrders).toEqual([{ workOrderNo: 'WO-1' }]);
    },
  );

  it('also hides the customer id from mechanics', () => {
    expect(sanitizeCustomerDataForRole(record, 'MEC')).not.toHaveProperty(
      'customerId',
    );
    expect(sanitizeCustomerDataForRole(record, 'STC')).toHaveProperty(
      'customerId',
    );
  });

  it('treats an unknown role as the most restricted', () => {
    const result = sanitizeCustomerDataForRole(record, 'UNKNOWN');

    expect(result).not.toHaveProperty('phoneNumber');
    expect(result).not.toHaveProperty('taxId');
  });

  it('masks short or missing phone numbers safely', () => {
    expect(maskPhoneNumber('12')).toBe('xxx');
    expect(maskPhoneNumber(undefined)).toBeUndefined();
  });

  it('limits phone search and vehicle documents to customer-facing roles', () => {
    expect(canSearchCustomersByPhone('SAL')).toBe(true);
    expect(canSearchCustomersByPhone('ACC')).toBe(false);
    expect(canViewVehicleDocuments('MNG')).toBe(true);
    expect(canViewVehicleDocuments('ACC')).toBe(false);
    expect(canViewVehicleDocuments('MEC')).toBe(false);
  });
});
