import { StockManagementService } from './stock-management.service';
import { EStockReferenceType } from './enums/stock.enum';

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
      increaseStock: jest.fn().mockResolvedValue(true),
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
