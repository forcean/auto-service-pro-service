import { Types } from 'mongoose';
import { StocksRepository } from 'src/repository/stock/stock.repository';
import { startTestDatabase, type TestDatabase } from './database';

/** D-4 (F-017): the stock list shows the most recently changed stock first. */
describe('stock list order on a real database', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await startTestDatabase();
  });

  afterEach(() => db.reset());
  afterAll(() => db?.stop());

  it('sorts by updatedAt, newest first', async () => {
    const at = (minutes: number) => new Date(Date.UTC(2026, 11, 1, 0, minutes));
    await db.connection.collection('stocks').insertMany(
      [
        ['OLD', at(1)],
        ['NEWEST', at(30)],
        ['MIDDLE', at(10)],
      ].map(([sku, updatedAt]) => ({
        productId: new Types.ObjectId(),
        sku,
        quantity: 1,
        reserved: 0,
        isDeleted: false,
        updatedAt,
      })),
    );

    const list = await db.module.get(StocksRepository).getStocks({});

    expect(list.data.map((stock) => stock.sku)).toEqual([
      'NEWEST',
      'MIDDLE',
      'OLD',
    ]);
  });
});
