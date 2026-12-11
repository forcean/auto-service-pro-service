import { Types } from 'mongoose';
import type { AuthUser } from 'src/types/user.type';
import { StocksRepository } from 'src/repository/stock/stock.repository';
import { StockMovementRepository } from 'src/repository/stock-movement/stock-movement.repository';
import { StockManagementService } from 'src/routes/stock-management/stock-management.service';
import { EStockReferenceType } from 'src/routes/stock-management/enums/stock.enum';
import { settleAll, startTestDatabase, type TestDatabase } from './database';

/** C4 (F-013): the database, not the caller, keeps available >= 0. */
describe('stock guards on a real database', () => {
  const user = { publicId: 'stc-1', role: 'STC' } as AuthUser;
  let db: TestDatabase;
  let stocks: StocksRepository;
  let movements: StockMovementRepository;

  beforeAll(async () => {
    db = await startTestDatabase();
    stocks = db.module.get(StocksRepository);
    movements = db.module.get(StockMovementRepository);
  });

  afterEach(() => db.reset());
  afterAll(() => db?.stop());

  async function createStock(quantity: number): Promise<string> {
    const productId = new Types.ObjectId().toString();
    await stocks.createStock(
      {
        productId,
        sku: `SKU-${productId}`,
        quantity,
        reserved: 0,
        minStock: 0,
      },
      user,
    );
    return productId;
  }

  function stockService(accounting: Record<string, jest.Mock> = {}) {
    return new StockManagementService(
      stocks,
      movements,
      {
        getProductById: jest
          .fn()
          .mockResolvedValue({ sku: 'SKU', price: { cost: 100 } }),
      } as never,
      {
        isActive: jest.fn().mockResolvedValue(false),
        postSource: jest.fn().mockResolvedValue({}),
        ...accounting,
      } as never,
    );
  }

  it('lets exactly one of ten concurrent reservations take the last unit, without a transaction', async () => {
    const productId = await createStock(1);

    const { fulfilled } = await settleAll(
      Array.from(
        { length: 10 },
        () => () => stocks.increaseReserved(productId, 1, user),
      ),
    );

    expect(fulfilled.filter((balance) => balance !== null)).toHaveLength(1);
    await expect(stocks.getByProductId(productId)).resolves.toMatchObject({
      quantity: 1,
      reserved: 1,
    });
  });

  it('never lets a direct issue eat into reserved units', async () => {
    const productId = await createStock(3);
    await stocks.increaseReserved(productId, 2, user);

    await expect(stocks.decreaseStock(productId, 2, user)).resolves.toBeNull();
    await expect(stocks.decreaseStock(productId, 1, user)).resolves.toEqual(
      expect.objectContaining({ quantity: 2, reserved: 2 }),
    );
  });

  it('records one movement per successful reservation, matching the final balance', async () => {
    const productId = await createStock(2);
    const service = stockService();

    const { fulfilled, rejected } = await settleAll(
      Array.from(
        { length: 3 },
        () => () =>
          service.reserveStock(productId, { quantity: 1 } as never, user),
      ),
    );

    expect(fulfilled).toHaveLength(2);
    expect(rejected).toEqual([expect.objectContaining({ resultCode: '4002' })]);
    const recorded = await db.connection
      .collection('stock_movements')
      .find({ productId: productIdAsStored(productId) })
      .sort({ afterQty: 1 })
      .toArray();
    expect(recorded.map((m): unknown[] => [m.beforeQty, m.afterQty])).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });

  it('rolls back the stock change when a later step of the transaction fails', async () => {
    const productId = await createStock(5);
    const service = stockService({
      postSource: jest.fn().mockRejectedValue(new Error('journal failed')),
    });

    await expect(
      service.receiveStock(
        productId,
        { quantity: 3, referenceType: EStockReferenceType.MANUAL } as never,
        user,
        undefined,
        100,
      ),
    ).rejects.toThrow('journal failed');

    await expect(stocks.getByProductId(productId)).resolves.toMatchObject({
      quantity: 5,
    });
    await expect(
      db.connection
        .collection('stock_movements')
        .countDocuments({ productId: productIdAsStored(productId) }),
    ).resolves.toBe(0);
  });

  // F-064: `type: Types.ObjectId` makes the path Mixed, so the string the
  // service passes is stored as a string and ObjectId queries miss it. This
  // test fails today (hence it.failing); it starts passing once the schemas
  // use Schema.Types.ObjectId, and must then become a normal it().
  it.failing('stores a movement productId as an ObjectId (F-064)', async () => {
    const productId = await createStock(1);
    await stockService().reserveStock(
      productId,
      { quantity: 1 } as never,
      user,
    );

    await expect(
      db.connection
        .collection('stock_movements')
        .countDocuments({ productId: new Types.ObjectId(productId) }),
    ).resolves.toBe(1);
  });
});

/** Matches the product id whether it was stored as a string or an ObjectId. */
function productIdAsStored(productId: string) {
  return { $in: [productId, new Types.ObjectId(productId)] };
}
