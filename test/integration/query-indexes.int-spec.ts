import { Types } from 'mongoose';
import { startTestDatabase, type TestDatabase } from './database';

type ExplainStage = {
  stage?: string;
  inputStage?: ExplainStage;
  inputStages?: ExplainStage[];
};

/** Every stage of a winning plan, depth first. */
function stages(plan: ExplainStage | undefined): string[] {
  if (!plan) return [];
  return [
    plan.stage ?? '',
    ...stages(plan.inputStage),
    ...(plan.inputStages ?? []).flatMap(stages),
  ];
}

/** D-3: the hot work-order and quotation reads use an index, not a scan. */
describe('query indexes on a real database', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await startTestDatabase();
    await Promise.all(
      Object.values(db.connection.models).map((model) => model.syncIndexes()),
    );
    const vehicleId = new Types.ObjectId();
    await db.connection.collection('work_orders').insertMany(
      Array.from({ length: 50 }, (_, index) => ({
        workOrderNo: `WO-${index}`,
        vehicleId: index % 5 === 0 ? vehicleId : new Types.ObjectId(),
        status: index % 2 ? 'COMPLETED' : 'CANCELLED',
        checkInDate: new Date(Date.UTC(2026, 0, 1 + index)),
        isDeleted: false,
      })),
    );
  });

  afterAll(async () => {
    await db?.reset();
    await db?.stop();
  });

  const winningStages = async (
    collection: string,
    filter: Record<string, unknown>,
    sort: Record<string, 1 | -1>,
  ) => {
    const explained = (await db.connection
      .collection(collection)
      .find(filter)
      .sort(sort)
      .explain('queryPlanner')) as {
      queryPlanner: {
        winningPlan: ExplainStage & { queryPlan?: ExplainStage };
      };
    };
    const plan = explained.queryPlanner.winningPlan;
    return stages(plan.queryPlan ?? plan);
  };

  it('reads one vehicle history through an index', async () => {
    const used = await winningStages(
      'work_orders',
      { isDeleted: { $ne: true }, vehicleId: new Types.ObjectId() },
      { checkInDate: -1 },
    );
    expect(used).toContain('IXSCAN');
    expect(used).not.toContain('COLLSCAN');
    expect(used).not.toContain('SORT');
  });

  it('lists work orders of one status newest first through an index', async () => {
    const used = await winningStages(
      'work_orders',
      { isDeleted: false, status: 'COMPLETED' },
      { checkInDate: -1 },
    );
    expect(used).toContain('IXSCAN');
    expect(used).not.toContain('COLLSCAN');
    expect(used).not.toContain('SORT');
  });

  it('finds the latest quotation of a work order through an index', async () => {
    const used = await winningStages(
      'quotations',
      { workOrderId: new Types.ObjectId(), isLatest: true },
      { _id: 1 },
    );
    expect(used).toContain('IXSCAN');
    expect(used).not.toContain('COLLSCAN');
  });
});
