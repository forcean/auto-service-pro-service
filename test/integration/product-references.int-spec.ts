import { Types } from 'mongoose';
import { QuotationRepository } from 'src/repository/quotation/quotation.repository';
import { PartIssueRepository } from 'src/repository/part-issue/part-issue.repository';
import { WorkOrderRepository } from 'src/repository/work-order/work-order.repository';
import { EQuotationStatus } from 'src/routes/quotation/enums/quotation.enum';
import { EPartIssueStatus } from 'src/routes/part-issue/enums/part-issue.enum';
import { EWorkOrderStatus } from 'src/routes/work-order/enums/work-order.enum';
import { startTestDatabase, type TestDatabase } from './database';

/** B9 (F-043): the lookups that keep a product in use from being deleted. */
describe('product reference lookups on a real database', () => {
  let db: TestDatabase;
  const productId = new Types.ObjectId();

  beforeAll(async () => {
    db = await startTestDatabase();
  });

  afterEach(() => db.reset());
  afterAll(() => db?.stop());

  const insertQuotation = (
    workOrderId: Types.ObjectId,
    status: EQuotationStatus,
    isLatest = true,
  ) =>
    db.connection.collection('quotations').insertOne({
      quotationNo: `QT-${new Types.ObjectId().toString()}`,
      workOrderId,
      status,
      isLatest,
      isDeleted: false,
      items: [{ productId, sku: 'SKU1' }],
    });

  it('finds work orders whose live latest quotation lists the product', async () => {
    const live = new Types.ObjectId();
    const rejected = new Types.ObjectId();
    const oldVersion = new Types.ObjectId();
    await insertQuotation(live, EQuotationStatus.APPROVED);
    await insertQuotation(rejected, EQuotationStatus.REJECTED);
    await insertQuotation(oldVersion, EQuotationStatus.DRAFT, false);

    const ids = await db.module
      .get(QuotationRepository)
      .findWorkOrderIdsQuotingProduct(productId.toString());

    expect(ids.map(String)).toEqual([live.toString()]);
  });

  it('tells open work orders from closed ones', async () => {
    const open = new Types.ObjectId();
    const closed = new Types.ObjectId();
    await db.connection.collection('work_orders').insertMany([
      {
        _id: open,
        workOrderNo: 'WO-OPEN',
        status: EWorkOrderStatus.IN_PROGRESS,
        isDeleted: false,
      },
      {
        _id: closed,
        workOrderNo: 'WO-DONE',
        status: EWorkOrderStatus.COMPLETED,
        isDeleted: false,
      },
    ]);
    const workOrders = db.module.get(WorkOrderRepository);

    await expect(workOrders.hasOpenWorkOrder([closed])).resolves.toBe(false);
    await expect(workOrders.hasOpenWorkOrder([closed, open])).resolves.toBe(
      true,
    );
    await expect(workOrders.hasOpenWorkOrder([])).resolves.toBe(false);
  });

  it('finds an open part issue for the product and ignores finished ones', async () => {
    const target = db.connection.collection('part_issues');
    const partIssues = db.module.get(PartIssueRepository);

    await target.insertOne({
      issueNo: 'PI-1',
      status: EPartIssueStatus.ISSUED,
      isDeleted: false,
      items: [{ productId, sku: 'SKU1' }],
    });
    await expect(
      partIssues.hasOpenIssueForProduct(productId.toString()),
    ).resolves.toBe(false);

    await target.insertOne({
      issueNo: 'PI-2',
      status: EPartIssueStatus.RESERVED,
      isDeleted: false,
      items: [{ productId, sku: 'SKU1' }],
    });
    await expect(
      partIssues.hasOpenIssueForProduct(productId.toString()),
    ).resolves.toBe(true);
  });
});
