import { OperationsService } from 'src/routes/operations/services/operations.service';
import { EUserRole } from 'src/common/dto/roles.enum';

describe('OperationsService', () => {
  const manager = {
    id: 'user-id',
    publicId: 'manager-1',
    email: 'manager@example.com',
    firstname: 'Manager',
    lastname: 'One',
    role: EUserRole.Manager,
    activeFlag: true,
    permissions: [],
  };

  it('snapshots expected cash from opening float, cash payments, and cash refunds', async () => {
    const operationsRepository = {
      getDailyReport: jest.fn().mockResolvedValue({
        cashDrawer: {
          cashPayments: 850,
          cashRefunds: 50,
          unclassifiedRefunds: 20,
        },
      }),
    };
    const dailyClosingRepository = {
      findByBusinessDate: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ businessDate: '2026-10-23' }),
    };
    const service = new OperationsService(
      operationsRepository as any,
      dailyClosingRepository as any,
    );

    await service.closeDaily(
      {
        date: '2026-10-23',
        openingCash: 100,
        declaredCash: 875,
        note: 'counted by manager',
      },
      manager,
    );

    expect(dailyClosingRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedCash: 900,
        variance: -25,
        cashPayments: 850,
        cashRefunds: 50,
        unclassifiedRefunds: 20,
      }),
      manager,
    );
  });

  it('builds the shared home workspace with Bangkok-day boundaries and the authenticated role', async () => {
    const operationsRepository = {
      getHomeDashboard: jest
        .fn()
        .mockResolvedValue({ businessDate: '2026-11-23' }),
    };
    const service = new OperationsService(
      operationsRepository as any,
      {} as any,
    );

    const result = await service.getHomeDashboard(manager);

    expect(result).toEqual({ businessDate: '2026-11-23' });
    expect(operationsRepository.getHomeDashboard).toHaveBeenCalledWith(
      expect.any(Date),
      expect.any(Date),
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      manager,
    );
  });

  it('denies management control-center data to a non-leadership role', async () => {
    const service = new OperationsService({} as any, {} as any);
    const accountant = { ...manager, role: EUserRole.Accountant };

    await expect(
      service.getManagementOverview('2026-11-23', accountant),
    ).rejects.toMatchObject({
      resultCode: '4030',
      response: {
        developerMessage: 'System owner, admin, or manager access is required',
      },
    });
  });
});
