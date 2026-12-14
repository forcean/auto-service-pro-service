import { Types } from 'mongoose';
import { InvoiceRepository } from 'src/repository/invoice/invoice.repository';
import { WorkOrderTaskRepository } from 'src/repository/work-order-task/work-order-task.repository';
import { PartIssueRepository } from 'src/repository/part-issue/part-issue.repository';
import { startTestDatabase, type TestDatabase } from './database';

/** D-2 (F-058): list lookups load many work orders in one query. */
describe('batch list lookups on a real database', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await startTestDatabase();
  });

  afterEach(() => db.reset());
  afterAll(() => db?.stop());

  it('finds non-void invoices by work-order id or number', async () => {
    const byId = new Types.ObjectId();
    const byNo = new Types.ObjectId();
    const voided = new Types.ObjectId();
    await db.connection.collection('invoices').insertMany([
      {
        invoiceNo: 'INV-1',
        workOrderId: byId,
        workOrderNo: 'X',
        status: 'ISSUED',
        isDeleted: false,
      },
      {
        invoiceNo: 'INV-2',
        workOrderNo: 'WO-2',
        status: 'PAID',
        isDeleted: false,
      },
      {
        invoiceNo: 'INV-3',
        workOrderId: voided,
        workOrderNo: 'WO-3',
        status: 'VOID',
        isDeleted: false,
      },
    ]);

    const invoices = await db.module
      .get(InvoiceRepository)
      .findActiveByWorkOrders([
        { _id: byId, workOrderNo: 'WO-1' },
        { _id: byNo, workOrderNo: 'WO-2' },
        { _id: voided, workOrderNo: 'WO-3' },
      ]);

    expect(invoices.map((invoice) => invoice.workOrderNo).sort()).toEqual([
      'WO-2',
      'X',
    ]);
  });

  it('loads tasks and part issues of several work orders at once', async () => {
    await db.connection.collection('work_order_tasks').insertMany([
      {
        taskNo: 'T1',
        workOrderNo: 'WO-1',
        status: 'FINISHED',
        isDeleted: false,
      },
      {
        taskNo: 'T2',
        workOrderNo: 'WO-2',
        status: 'IN_PROGRESS',
        isDeleted: false,
      },
      {
        taskNo: 'T3',
        workOrderNo: 'WO-3',
        status: 'FINISHED',
        isDeleted: false,
      },
      {
        taskNo: 'T4',
        workOrderNo: 'WO-1',
        status: 'FINISHED',
        isDeleted: true,
      },
    ]);
    await db.connection.collection('part_issues').insertMany([
      {
        issueNo: 'PI-1',
        workOrderNo: 'WO-1',
        status: 'ISSUED',
        isDeleted: false,
        items: [],
      },
      {
        issueNo: 'PI-2',
        workOrderNo: 'WO-9',
        status: 'ISSUED',
        isDeleted: false,
        items: [],
      },
    ]);

    const tasks = await db.module
      .get(WorkOrderTaskRepository)
      .getByWorkOrderNos(['WO-1', 'WO-2']);
    const issues = await db.module
      .get(PartIssueRepository)
      .getPartIssuesByWorkOrderNos(['WO-1', 'WO-2']);

    expect(tasks.map((task) => task.workOrderNo).sort()).toEqual([
      'WO-1',
      'WO-2',
    ]);
    expect(issues.map((issue) => issue.issueNo)).toEqual(['PI-1']);
    await expect(
      db.module.get(WorkOrderTaskRepository).getByWorkOrderNos([]),
    ).resolves.toEqual([]);
  });
});
