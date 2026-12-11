import 'reflect-metadata';

import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  CreateCustomerCreditTransferDto,
  CreatePaymentDto,
  CreateRefundDto,
  CreateWorkOrderPaymentDto,
} from 'src/routes/billing/dtos/billing.dto';
import { CreateJournalDto } from 'src/routes/accounting/dtos/accounting.dto';
import {
  PayPurchaseOrderDto,
  ReceivePurchaseOrderDto,
} from 'src/routes/purchase-order/dtos/purchase-order.dto';

const KEY = '11111111-1111-4111-8111-111111111111';

// Every request that moves money or stock must carry a key (F-033), so a
// double click or a retried request is recorded once.
const MONEY_REQUESTS: [string, new () => object, Record<string, unknown>][] = [
  ['invoice payment', CreatePaymentDto, { amount: 100, method: 'CASH' }],
  [
    'work-order payment',
    CreateWorkOrderPaymentDto,
    { amount: 100, method: 'CASH', type: 'DEPOSIT' },
  ],
  ['refund request', CreateRefundDto, { amount: 10, reason: 'Overpaid' }],
  ['customer credit transfer', CreateCustomerCreditTransferDto, { amount: 10 }],
  [
    'journal entry',
    CreateJournalDto,
    {
      date: '2026-12-11',
      description: 'Adjustment',
      lines: [
        { accountCode: '1000', debit: 10, credit: 0 },
        { accountCode: '2000', debit: 0, credit: 10 },
      ],
    },
  ],
  [
    'purchase order receipt',
    ReceivePurchaseOrderDto,
    { productId: '507f1f77bcf86cd799439011', quantity: 1 },
  ],
  [
    'purchase order payment',
    PayPurchaseOrderDto,
    { amount: 100, method: 'CASH' },
  ],
];

function errorFields(dto: new () => object, body: Record<string, unknown>) {
  return validateSync(plainToInstance(dto, body)).map(
    (error) => error.property,
  );
}

describe('idempotency keys on money requests (F-033)', () => {
  it.each(MONEY_REQUESTS)('%s is refused without a key', (_name, dto, body) => {
    expect(errorFields(dto, body)).toContain('idempotencyKey');
  });

  it.each(MONEY_REQUESTS)(
    '%s is refused with a key that is not a UUID',
    (_name, dto, body) => {
      expect(errorFields(dto, { ...body, idempotencyKey: 'abc' })).toContain(
        'idempotencyKey',
      );
    },
  );

  it.each(MONEY_REQUESTS)(
    '%s is accepted with a UUID key',
    (_name, dto, body) => {
      expect(errorFields(dto, { ...body, idempotencyKey: KEY })).toEqual([]);
    },
  );
});
