import { StockManagementService } from 'src/routes/stock-management/services/stock-management.service';
import { EStockReferenceType } from 'src/routes/stock-management/enums/stock.enum';

describe('StockManagementService receipt accounting', () => {
  const user = { publicId: 'staff-1', role: 'ADM' } as any;
  const stock = {
    productId: '507f1f77bcf86cd799439011',
    sku: 'PART-1',
    quantity: 10,
    reserved: 0,
    minStock: 5,
    averageCost: 50,
  };

  function createService() {
    const stocks = {
      getByProductId: jest.fn().mockResolvedValue(stock),
      increaseStock: jest.fn().mockResolvedValue({ quantity: 15, reserved: 0 }),
      setAverageCost: jest.fn().mockResolvedValue({ matchedCount: 1 }),
    };
    const movements = {
      createStockMovement: jest.fn().mockResolvedValue([{ _id: 'movement-1' }]),
      getAverageIssuedUnitCost: jest.fn().mockResolvedValue(40),
    };
    const products = {
      getProductById: jest
        .fn()
        .mockResolvedValue({ sku: 'PART-1', price: { cost: 50 } }),
    };
    const accounting = {
      postSource: jest.fn().mockResolvedValue({}),
      isActive: jest.fn().mockResolvedValue(true),
    };
    return {
      service: new StockManagementService(
        stocks as any,
        movements as any,
        products as any,
        accounting as any,
      ),
      stocks,
      accounting,
      movements,
    };
  }

  it('updates moving average and journals a manual receipt', async () => {
    const { service, stocks, accounting } = createService();
    const session = {} as any;

    await service.receiveStock(
      stock.productId,
      {
        quantity: 5,
        referenceType: EStockReferenceType.MANUAL,
      },
      user,
      session,
      80,
    );

    expect(stocks.setAverageCost).toHaveBeenCalledWith(
      stock.productId,
      60,
      session,
    );
    expect(accounting.postSource).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceType: 'STOCK_RECEIVE',
        sourceId: 'movement-1',
        lines: [
          { accountCode: '1300', debit: 400, credit: 0 },
          { accountCode: '4400', debit: 0, credit: 400 },
        ],
      }),
      session,
    );
  });

  it('leaves PO receipt journaling to the purchase order workflow', async () => {
    const { service, stocks, accounting } = createService();
    const session = {} as any;

    await service.receiveStock(
      stock.productId,
      {
        quantity: 5,
        referenceType: EStockReferenceType.PURCHASE_ORDER,
        referenceId: 'PO-1',
      },
      user,
      session,
      80,
    );

    expect(stocks.setAverageCost).toHaveBeenCalledWith(
      stock.productId,
      60,
      session,
    );
    expect(accounting.postSource).not.toHaveBeenCalled();
  });

  it('returns issued parts to stock and reverses their issue-time cost', async () => {
    const { service, stocks, movements, accounting } = createService();
    const session = {} as any;

    await service.returnPartIssueStock(
      stock.productId,
      {
        quantity: 2,
        referenceType: EStockReferenceType.PART_ISSUE,
        referenceId: 'PI-1',
      },
      user,
      session,
    );

    expect(movements.getAverageIssuedUnitCost).toHaveBeenCalledWith(
      'PI-1',
      stock.productId,
      session,
    );
    expect(movements.createStockMovement).toHaveBeenCalledWith(
      expect.objectContaining({ movementType: 'RETURN', unitCost: 40 }),
      user,
      session,
    );
    expect(stocks.increaseStock).toHaveBeenCalledWith(
      stock.productId,
      2,
      user,
      session,
    );
    expect(stocks.setAverageCost).toHaveBeenCalledWith(
      stock.productId,
      48.33,
      session,
    );
    expect(accounting.postSource).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceType: 'PART_ISSUE_RETURN',
        sourceId: 'movement-1',
        lines: [
          { accountCode: '1300', debit: 80, credit: 0 },
          { accountCode: '5100', debit: 0, credit: 80 },
        ],
      }),
      session,
    );
  });

  it('uses current moving-average cost for legacy issues without cost snapshots', async () => {
    const { service, movements, accounting } = createService();
    movements.getAverageIssuedUnitCost.mockResolvedValue(undefined);

    await service.returnPartIssueStock(
      stock.productId,
      {
        quantity: 1,
        referenceType: EStockReferenceType.PART_ISSUE,
        referenceId: 'PI-LEGACY',
      },
      user,
      {} as any,
    );

    expect(accounting.postSource).toHaveBeenCalledWith(
      expect.objectContaining({
        lines: [
          { accountCode: '1300', debit: 50, credit: 0 },
          { accountCode: '5100', debit: 0, credit: 50 },
        ],
      }),
      expect.anything(),
    );
  });
});

describe('StockManagementService guarded stock changes (F-013, F-015)', () => {
  const user = { publicId: 'staff-1', role: 'STC' } as any;
  const productId = '507f1f77bcf86cd799439011';
  // A stale read: the guarded update reports the real balance.
  const staleStock = {
    productId,
    sku: 'PART-1',
    quantity: 10,
    reserved: 0,
    minStock: 5,
    averageCost: 50,
  };

  function createService(stockOverrides: Record<string, jest.Mock> = {}) {
    const stocks = {
      getByProductId: jest.fn().mockResolvedValue(staleStock),
      existsByProductId: jest.fn().mockResolvedValue(false),
      createStock: jest.fn().mockResolvedValue({ _id: 'stock-1' }),
      increaseReserved: jest.fn(),
      decreaseReserved: jest.fn(),
      consumeReservedStock: jest.fn(),
      setCountedQuantity: jest.fn(),
      ...stockOverrides,
    };
    const movements = {
      createStockMovement: jest.fn().mockResolvedValue([{ _id: 'movement-1' }]),
    };
    const products = { setStockedFlag: jest.fn().mockResolvedValue(true) };
    const accounting = {
      postSource: jest.fn().mockResolvedValue({}),
      isActive: jest.fn().mockResolvedValue(false),
    };
    const service = new StockManagementService(
      stocks as any,
      movements as any,
      products as any,
      accounting as any,
    );
    return { service, stocks, movements };
  }

  const recordedMovement = (movements: { createStockMovement: jest.Mock }) =>
    movements.createStockMovement.mock.calls[0][0] as Record<string, unknown>;

  it('refuses a reservation the guard rejects and records nothing', async () => {
    const { service, movements } = createService({
      increaseReserved: jest.fn().mockResolvedValue(null),
    });

    await expect(
      service.reserveStock(productId, { quantity: 3 } as any, user),
    ).rejects.toMatchObject({ resultCode: '4002' });
    expect(movements.createStockMovement).not.toHaveBeenCalled();
  });

  it('records a reservation from the updated balance, not the earlier read', async () => {
    const { service, movements } = createService({
      increaseReserved: jest
        .fn()
        .mockResolvedValue({ quantity: 10, reserved: 7 }),
    });

    await service.reserveStock(productId, { quantity: 3 } as any, user);

    expect(recordedMovement(movements)).toMatchObject({
      movementType: 'RESERVE',
      beforeQty: 4,
      afterQty: 7,
    });
  });

  it('refuses releasing more than is reserved', async () => {
    const { service } = createService({
      decreaseReserved: jest.fn().mockResolvedValue(null),
    });

    await expect(
      service.releaseReservation(productId, { quantity: 3 } as any, user),
    ).rejects.toMatchObject({ resultCode: '4003' });
  });

  it('issues reserved stock with before/after from the updated balance', async () => {
    const { service, movements } = createService({
      consumeReservedStock: jest
        .fn()
        .mockResolvedValue({ quantity: 6, reserved: 0 }),
    });

    const result = await service.consumeReservedStock(
      productId,
      { quantity: 2 } as any,
      user,
    );

    expect(result).toMatchObject({ beforeQty: 8, afterQty: 6 });
    expect(recordedMovement(movements)).toMatchObject({
      movementType: 'ISSUE',
      beforeQty: 8,
      afterQty: 6,
    });
  });

  it('refuses issuing when the reservation is gone', async () => {
    const { service } = createService({
      consumeReservedStock: jest.fn().mockResolvedValue(null),
    });

    await expect(
      service.consumeReservedStock(productId, { quantity: 2 } as any, user),
    ).rejects.toMatchObject({ resultCode: '4003' });
  });

  it('refuses a count below the reserved quantity', async () => {
    const { service } = createService({
      setCountedQuantity: jest.fn().mockResolvedValue(null),
    });

    await expect(
      service.adjustStockInSession(
        productId,
        { actualQuantity: 1 } as any,
        user,
        {} as any,
      ),
    ).rejects.toMatchObject({ resultCode: '4001' });
  });

  it('records a count adjustment from the quantity before the update', async () => {
    const { service, movements } = createService({
      setCountedQuantity: jest
        .fn()
        .mockResolvedValue({ quantity: 12, reserved: 0 }),
    });

    const result = await service.adjustStockInSession(
      productId,
      { actualQuantity: 9 } as any,
      user,
      {} as any,
    );

    expect(result).toMatchObject({ beforeQty: 12, afterQty: 9 });
    expect(recordedMovement(movements)).toMatchObject({
      beforeQty: 12,
      afterQty: 9,
    });
  });

  it('records an opening movement for a new stock record with quantity', async () => {
    const { service, stocks, movements } = createService();

    await service.createStock(
      { productId, sku: 'PART-1', quantity: 10, reserved: 4, averageCost: 50 },
      user,
    );

    expect(stocks.createStock).toHaveBeenCalledWith(
      expect.objectContaining({ quantity: 10, reserved: 0 }),
      user,
      undefined,
    );
    expect(recordedMovement(movements)).toMatchObject({
      movementType: 'RECEIVE',
      referenceType: EStockReferenceType.INITIAL_STOCK,
      beforeQty: 0,
      afterQty: 10,
      unitCost: 50,
    });
  });

  it('writes no movement for a new record with zero quantity', async () => {
    const { service, movements } = createService();

    await service.createStock({ productId, sku: 'PART-1', quantity: 0 }, user);

    expect(movements.createStockMovement).not.toHaveBeenCalled();
  });
});
