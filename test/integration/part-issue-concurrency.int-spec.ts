import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type ClientSession, type Connection } from 'mongoose';
import type { AuthUser } from 'src/types/user.type';
import { PartIssueRepository } from 'src/repository/part-issue/part-issue.repository';
import { QuotationRepository } from 'src/repository/quotation/quotation.repository';
import { ProductsRepository } from 'src/repository/products/products.repository';
import { WorkOrderRepository } from 'src/repository/work-order/work-order.repository';
import { PartIssueService } from 'src/routes/part-issue/services/part-issue.service';
import type { CreatePartIssueDto } from 'src/routes/part-issue/dtos/part-issue.dto';
import { EPartIssueReason } from 'src/routes/part-issue/enums/part-issue.enum';
import { settleAll, startTestDatabase, type TestDatabase } from './database';

/**
 * C5 (F-021): concurrent part-issue requests cannot together exceed the
 * approved quotation quantity. Real transactions, real write conflicts.
 */
describe('part-issue creation under concurrency', () => {
  const user = { publicId: 'stc-1', role: 'STC' } as AuthUser;
  const productId = new Types.ObjectId().toString();
  const QUOTED_QTY = 2;
  let db: TestDatabase;
  let service: PartIssueService;
  let workOrderId: Types.ObjectId;
  let quotationId: Types.ObjectId;

  beforeAll(async () => {
    db = await startTestDatabase();
    const workOrderRepository = db.module.get(WorkOrderRepository);
    let issueSeq = 0;
    service = new PartIssueService(
      db.module.get<Connection>(getConnectionToken('autoservice')),
      db.module.get(PartIssueRepository),
      db.module.get(QuotationRepository),
      {} as never,
      // The two WorkOrderService methods part-issue creation uses, backed by
      // the real repository.
      {
        getWorkOrderByNo: (workOrderNo: string, session?: ClientSession) =>
          workOrderRepository.getByWorkOrderNo(workOrderNo, session),
        lockForPartIssue: (id: string, session: ClientSession) =>
          workOrderRepository.bumpPartIssueRevision(id, session),
      } as never,
      {
        getTaskForUser: jest.fn((taskNo: string) =>
          Promise.resolve({ taskNo, workOrderNo: 'WO-1' }),
        ),
      } as never,
      {
        generate: jest.fn(() => Promise.resolve(`PI-${++issueSeq}`)),
      } as never,
      {} as never,
      {} as never,
      db.module.get(ProductsRepository),
    );
  });

  beforeEach(async () => {
    workOrderId = new Types.ObjectId();
    quotationId = new Types.ObjectId();
    await db.connection.collection('work_orders').insertOne({
      _id: workOrderId,
      workOrderNo: 'WO-1',
      vehicleId: new Types.ObjectId(),
      status: 'IN_PROGRESS',
      currentQuotationId: quotationId,
      billingExempt: false,
      isDeleted: false,
      mileage: 1000,
      partIssueRevision: 0,
    });
    await db.connection.collection('products').insertOne({
      _id: new Types.ObjectId(productId),
      sku: 'BP-1',
      name: 'Brake pad (catalogue)',
      isDeleted: false,
    });
    await db.connection.collection('quotations').insertOne({
      _id: quotationId,
      quotationNo: 'QT-1',
      workOrderId,
      status: 'APPROVED',
      isDeleted: false,
      items: [
        {
          itemType: 'PART',
          productId,
          sku: 'BP-1',
          description: 'Brake pad',
          quantity: QUOTED_QTY,
          unitPrice: 100,
        },
      ],
    });
  });

  afterEach(() => db.reset());
  afterAll(() => db?.stop());

  const request = (requestedQty: number): CreatePartIssueDto =>
    ({
      workOrderNo: 'WO-1',
      taskNo: 'WO-1-T001',
      quotationId: quotationId.toString(),
      items: [
        {
          productId,
          sku: 'BP-1',
          productName: 'Brake pad',
          requestedQty,
          reason: EPartIssueReason.NORMAL,
          isAdditionalCharge: false,
          unitPrice: 100,
        },
      ],
    }) as CreatePartIssueDto;

  const requestedTotal = async (): Promise<number> => {
    const issues = await db.connection
      .collection('part_issues')
      .find({ workOrderNo: 'WO-1' })
      .toArray();
    return issues
      .flatMap((issue) => issue.items as Array<{ requestedQty: number }>)
      .reduce((sum, item) => sum + item.requestedQty, 0);
  };

  it('lets only one of two simultaneous requests for the full quantity through', async () => {
    const { fulfilled, rejected } = await settleAll([
      () => service.createIssue(request(QUOTED_QTY), user),
      () => service.createIssue(request(QUOTED_QTY), user),
    ]);

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toEqual([expect.objectContaining({ resultCode: '4009' })]);
    await expect(requestedTotal()).resolves.toBe(QUOTED_QTY);
  });

  it('never exceeds the quoted quantity under a burst of single-unit requests', async () => {
    const { fulfilled } = await settleAll(
      Array.from(
        { length: 6 },
        () => () => service.createIssue(request(1), user),
      ),
    );

    expect(fulfilled).toHaveLength(QUOTED_QTY);
    await expect(requestedTotal()).resolves.toBe(QUOTED_QTY);
  });

  it('stores the catalogue name and quoted price, not what the client sent (F-020)', async () => {
    await service.createIssue(
      {
        ...request(1),
        items: [
          { ...request(1).items[0], productName: 'Tampered', unitPrice: 1 },
        ],
      } as CreatePartIssueDto,
      user,
    );

    const issue = await db.connection
      .collection('part_issues')
      .findOne({ workOrderNo: 'WO-1' });
    expect(issue?.items).toEqual([
      expect.objectContaining({
        sku: 'BP-1',
        productName: 'Brake pad (catalogue)',
        unitPrice: 100,
      }),
    ]);
  });
});
