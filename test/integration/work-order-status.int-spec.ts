import { Types } from 'mongoose';
import type { AuthUser } from 'src/types/user.type';
import { WorkOrderRepository } from 'src/repository/work-order/work-order.repository';
import { EWorkOrderStatus } from 'src/routes/work-order/enums/work-order.enum';
import { settleAll, startTestDatabase, type TestDatabase } from './database';

/** C8 (F-024): a status write only lands on the status it was validated against. */
describe('work-order status writes on a real database', () => {
  const manager = { publicId: 'mng-1', role: 'MNG' } as AuthUser;
  let db: TestDatabase;
  let workOrderId: Types.ObjectId;

  beforeAll(async () => {
    db = await startTestDatabase();
  });

  beforeEach(async () => {
    workOrderId = new Types.ObjectId();
    await db.connection.collection('work_orders').insertOne({
      _id: workOrderId,
      workOrderNo: 'WO-1',
      vehicleId: new Types.ObjectId(),
      status: EWorkOrderStatus.WAITING_QC,
      isDeleted: false,
    });
  });

  afterEach(() => db.reset());
  afterAll(() => db?.stop());

  it('lets only one of two concurrent transitions from the same status win', async () => {
    const workOrders = db.module.get(WorkOrderRepository);
    const id = workOrderId.toString();

    const { fulfilled } = await settleAll([
      () =>
        workOrders.updateStatus(
          id,
          EWorkOrderStatus.WAITING_QC,
          EWorkOrderStatus.QC_APPROVED,
          manager,
        ),
      () =>
        workOrders.updateStatus(
          id,
          EWorkOrderStatus.WAITING_QC,
          EWorkOrderStatus.CANCELLED,
          manager,
        ),
    ]);

    const written = fulfilled.filter((result) => result !== null);
    expect(written).toHaveLength(1);
    const stored = await db.connection
      .collection('work_orders')
      .findOne({ _id: workOrderId });
    expect(stored?.status).toBe(written[0]?.status);
  });

  it('does not write over a status that changed since it was read', async () => {
    const workOrders = db.module.get(WorkOrderRepository);

    const result = await workOrders.updateStatus(
      workOrderId.toString(),
      EWorkOrderStatus.IN_PROGRESS,
      EWorkOrderStatus.WAITING_QC,
      manager,
    );

    expect(result).toBeNull();
  });
});
