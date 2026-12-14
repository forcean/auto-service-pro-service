jest.mock(
  'src/routes/stock-management/services/stock-management.service',
  () => ({
    StockManagementService: class StockManagementService {},
  }),
);
jest.mock('src/repository/products/products.repository', () => ({
  ProductsRepository: class ProductsRepository {},
}));
jest.mock('src/repository/purchase-order/purchase-order.repository', () => ({
  PurchaseOrderRepository: class PurchaseOrderRepository {},
}));
jest.mock('src/repository/supplier/supplier.repository', () => ({
  SupplierRepository: class SupplierRepository {},
}));

import { PurchaseOrderService } from 'src/routes/purchase-order/services/purchase-order.service';
import { EPaymentMethod } from 'src/routes/billing/enums/billing.enum';

describe('PurchaseOrderService approval and receipt', () => {
  const stc = { role: 'STC', publicId: 'stock-1' } as any;
  const manager = { role: 'MNG', publicId: 'manager-1' } as any;

  function createService() {
    const session = {
      withTransaction: jest.fn(async (callback: () => Promise<void>) =>
        callback(),
      ),
      endSession: jest.fn(),
    };
    const orders = {
      startSession: jest.fn().mockResolvedValue(session),
      changeStatus: jest
        .fn()
        .mockResolvedValue({ poNo: 'PO-1', status: 'APPROVED' }),
      findByNo: jest.fn(),
      findByReceiptIdempotencyKey: jest.fn().mockResolvedValue(null),
      findByPaymentIdempotencyKey: jest.fn().mockResolvedValue(null),
      receive: jest.fn(),
      addPayment: jest.fn(),
      setStatus: jest.fn().mockResolvedValue({ matchedCount: 1 }),
    };
    const stock = {
      receiveStock: jest.fn().mockResolvedValue({ success: true }),
    };
    const accounting = { postSource: jest.fn().mockResolvedValue({}) };
    const service = new PurchaseOrderService(
      {} as any,
      orders as any,
      {} as any,
      { generate: jest.fn().mockResolvedValue('PAY-1') } as any,
      stock as any,
      accounting as any,
      {} as any,
      {} as any,
    );
    return { service, orders, stock, accounting, session };
  }

  it('allows only ADM/MNG to approve a pending purchase order', async () => {
    const { service, orders } = createService();
    await expect(service.approve('PO-1', stc)).rejects.toMatchObject({
      resultCode: '4030',
    });
    expect(orders.changeStatus).not.toHaveBeenCalled();
    await service.approve('PO-1', manager);
    expect(orders.changeStatus).toHaveBeenCalledWith(
      'PO-1',
      'PENDING_APPROVAL',
      'APPROVED',
      expect.objectContaining({ approvedBy: 'manager-1' }),
    );
  });

  it('rejects receiving more than the remaining approved quantity', async () => {
    const { service, orders, stock } = createService();
    orders.findByNo.mockResolvedValue({
      status: 'PARTIALLY_RECEIVED',
      items: [
        {
          productId: 'part-1',
          quantity: 5,
          receivedQuantity: 4,
          unitCost: 100,
        },
      ],
    });
    await expect(
      service.receive(
        'PO-1',
        {
          idempotencyKey: '11111111-1111-4111-8111-111111111111',
          productId: 'part-1',
          quantity: 2,
        },
        stc,
      ),
    ).rejects.toMatchObject({ resultCode: '4001' });
    expect(stock.receiveStock).not.toHaveBeenCalled();
  });

  it('receives approved stock and records payable in the same transaction', async () => {
    const { service, orders, stock, accounting, session } = createService();
    orders.findByNo.mockResolvedValue({
      status: 'APPROVED',
      items: [
        {
          productId: 'part-1',
          quantity: 5,
          receivedQuantity: 0,
          unitCost: 100,
        },
      ],
    });
    orders.receive.mockResolvedValue({
      items: [
        {
          productId: 'part-1',
          quantity: 5,
          receivedQuantity: 2,
          unitCost: 100,
        },
      ],
      receipts: [{ quantity: 2 }],
    });
    await service.receive(
      'PO-1',
      {
        idempotencyKey: '11111111-1111-4111-8111-111111111111',
        productId: 'part-1',
        quantity: 2,
      },
      stc,
    );
    expect(stock.receiveStock).toHaveBeenCalledWith(
      'part-1',
      expect.objectContaining({ referenceId: 'PO-1', quantity: 2 }),
      stc,
      session,
      100,
    );
    expect(accounting.postSource).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceType: 'PURCHASE_RECEIPT',
        lines: [
          { accountCode: '1300', debit: 200, credit: 0 },
          { accountCode: '2100', debit: 0, credit: 200 },
        ],
      }),
      session,
    );
    expect(orders.receive).toHaveBeenCalledWith(
      'PO-1',
      'part-1',
      2,
      0,
      'PARTIALLY_RECEIVED',
      'stock-1',
      [],
      '11111111-1111-4111-8111-111111111111',
      session,
    );
  });

  it('replays a goods receipt with the same idempotency key', async () => {
    const { service, orders, stock } = createService();
    const existing = {
      poNo: 'PO-1',
      receipts: [
        {
          idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
          productId: 'part-1',
          quantity: 2,
          allocations: [],
        },
      ],
    };
    orders.findByReceiptIdempotencyKey.mockResolvedValue(existing);

    const result = await service.receive(
      'PO-1',
      {
        idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
        productId: 'part-1',
        quantity: 2,
      },
      stc,
    );

    expect(result).toBe(existing);
    expect(orders.findByNo).not.toHaveBeenCalled();
    expect(orders.receive).not.toHaveBeenCalled();
    expect(stock.receiveStock).not.toHaveBeenCalled();
  });

  it('replays a Supplier payment with the same idempotency key', async () => {
    const { service, orders } = createService();
    const accountant = { role: 'ACC', publicId: 'accountant-1' } as any;
    const existing = {
      poNo: 'PO-1',
      payments: [
        {
          idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
          amount: 250,
          method: EPaymentMethod.CASH,
        },
      ],
    };
    orders.findByPaymentIdempotencyKey.mockResolvedValue(existing);

    const result = await service.pay(
      'PO-1',
      {
        idempotencyKey: 'f71dc275-4c18-480b-a976-aef73a8a0e41',
        amount: 250,
        method: EPaymentMethod.CASH,
      },
      accountant,
    );

    expect(result).toBe(existing);
    expect(orders.findByNo).not.toHaveBeenCalled();
    expect(orders.addPayment).not.toHaveBeenCalled();
  });
});
