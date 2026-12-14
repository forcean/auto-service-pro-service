import {
  aggregateBillableIssuedParts,
  allocateCustomerCredits,
  calculateLaborFactor,
  calculateLineAmount,
  getPaymentDateRange,
  hasUnresolvedPartIssues,
  prorateHeaderDiscount,
} from 'src/routes/billing/utils/billing.utils';

describe('Billing calculations', () => {
  it('blocks invoicing while any part request is still unresolved', () => {
    expect(hasUnresolvedPartIssues([{ status: 'REQUESTED' }])).toBe(true);
    expect(hasUnresolvedPartIssues([{ status: 'RESERVED' }])).toBe(true);
    expect(hasUnresolvedPartIssues([{ status: 'PARTIAL' }])).toBe(true);
    expect(hasUnresolvedPartIssues([{ status: 'ISSUED' }])).toBe(false);
    expect(hasUnresolvedPartIssues([{ status: 'CANCELLED' }])).toBe(false);
  });

  it('keeps issued quantities from cancelled requests and excludes complimentary additions', () => {
    const issuedParts = aggregateBillableIssuedParts([
      {
        issueNo: 'PI202611170001',
        status: 'CANCELLED',
        items: [
          {
            productId: 'part-1',
            issuedQty: 1,
            productName: 'Brake pad',
            sku: 'BP-1',
            reason: 'NORMAL',
          },
          {
            productId: 'part-1',
            issuedQty: 1,
            productName: 'Free clip',
            sku: 'CLIP-1',
            reason: 'ADDITIONAL',
            isAdditionalCharge: false,
          },
        ],
      },
    ]);

    expect(issuedParts.get('part-1')?.quantity).toBe(1);
    expect(issuedParts.size).toBe(1);
  });

  it('keeps every source issue number when the same part is issued twice', () => {
    const issuedParts = aggregateBillableIssuedParts([
      {
        issueNo: 'PI-1',
        status: 'ISSUED',
        items: [
          {
            productId: 'part-1',
            issuedQty: 1,
            productName: 'Brake pad',
            reason: 'NORMAL',
          },
        ],
      },
      {
        issueNo: 'PI-2',
        status: 'ISSUED',
        items: [
          {
            productId: 'part-1',
            issuedQty: 1,
            productName: 'Brake pad',
            reason: 'NORMAL',
          },
        ],
      },
    ]);

    expect(issuedParts.get('part-1')).toEqual(
      expect.objectContaining({
        quantity: 2,
        issueNos: ['PI-1', 'PI-2'],
      }),
    );
  });

  it('bills issued quantity minus returned quantity', () => {
    const issuedParts = aggregateBillableIssuedParts([
      {
        issueNo: 'PI-1',
        status: 'ISSUED',
        items: [
          {
            productId: 'part-1',
            issuedQty: 4,
            returnedQty: 1,
            productName: 'Brake pad',
            reason: 'NORMAL',
          },
        ],
      },
    ]);

    expect(issuedParts.get('part-1')?.quantity).toBe(3);
  });

  it('keeps a fully returned part with zero billable quantity', () => {
    const issuedParts = aggregateBillableIssuedParts([
      {
        issueNo: 'PI-1',
        status: 'ISSUED',
        items: [
          {
            productId: 'part-1',
            issuedQty: 2,
            returnedQty: 2,
            productName: 'Brake pad',
            reason: 'NORMAL',
          },
        ],
      },
    ]);

    expect(issuedParts.get('part-1')?.quantity).toBe(0);
  });

  it('uses actual task minutes against estimated minutes', () => {
    expect(
      calculateLaborFactor([
        { estimateMinute: 120, actualMinute: 90 },
        { estimateMinute: 60, actualMinute: 30 },
      ]),
    ).toBe(0.6666666666666666);
  });

  it('keeps quoted quantity when actual minutes are unavailable', () => {
    expect(
      calculateLaborFactor([{ estimateMinute: 120, actualMinute: 0 }]),
    ).toBe(1);
  });

  it('calculates a rounded line total', () => {
    expect(calculateLineAmount(2, 499.99, 50)).toBe(949.98);
  });

  it('applies older customer credits up to the remaining invoice balance', () => {
    const result = allocateCustomerCredits(
      [
        { _id: { toString: () => 'credit-1' }, creditNo: 'CC-1', amount: 100 },
        { _id: { toString: () => 'credit-2' }, creditNo: 'CC-2', amount: 100 },
      ],
      150,
    );

    expect(result).toEqual({
      allocations: [
        { creditId: 'credit-1', creditNo: 'CC-1', amount: 100 },
        { creditId: 'credit-2', creditNo: 'CC-2', amount: 50 },
      ],
      appliedAmount: 150,
      remainingAmount: 0,
    });
  });

  it('rejects a line discount greater than gross amount', () => {
    expect(() => calculateLineAmount(1, 100, 101)).toThrow();
  });

  it('uses Bangkok day boundaries for date-only payment filters', () => {
    const range = getPaymentDateRange('2026-09-19', '2026-09-19');

    expect(range.from?.toISOString()).toBe('2026-09-18T17:00:00.000Z');
    expect(range.to?.toISOString()).toBe('2026-09-19T16:59:59.999Z');
  });

  it('preserves exact timestamps in payment filters', () => {
    const range = getPaymentDateRange(
      '2026-09-19T10:30:00.000Z',
      '2026-09-19T11:30:00.000Z',
    );

    expect(range.from?.toISOString()).toBe('2026-09-19T10:30:00.000Z');
    expect(range.to?.toISOString()).toBe('2026-09-19T11:30:00.000Z');
  });

  describe('prorateHeaderDiscount (D9)', () => {
    it('keeps the full discount when everything quoted is billed', () => {
      expect(prorateHeaderDiscount(300, 3000, 3000)).toBe(300);
    });

    it('shares the discount in proportion to what is billed', () => {
      // Half of the quoted parts were used: half of the header discount.
      expect(prorateHeaderDiscount(300, 1500, 3000)).toBe(150);
      expect(prorateHeaderDiscount(100, 1000, 3000)).toBe(33.33);
    });

    it('never raises the discount above the quoted amount', () => {
      // Labour overrun makes the invoice larger than the quotation.
      expect(prorateHeaderDiscount(300, 3600, 3000)).toBe(300);
    });

    it('returns zero when there is nothing to discount', () => {
      expect(prorateHeaderDiscount(0, 1000, 3000)).toBe(0);
      expect(prorateHeaderDiscount(300, 0, 3000)).toBe(0);
      expect(prorateHeaderDiscount(300, 1000, 0)).toBe(0);
    });
  });
});
