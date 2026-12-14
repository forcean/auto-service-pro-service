import { OperationsRepository } from 'src/repository/operations/operations.repository';
import { EUserRole } from 'src/common/dto/roles.enum';

describe('OperationsRepository daily cash flow', () => {
  it('includes work-order prepayment receipts and refunds in daily cash totals', async () => {
    const invoiceModel = {
      find: () => ({ select: () => ({ lean: async () => [] }) }),
      aggregate: jest.fn((pipeline: unknown[]) => {
        const stages = JSON.stringify(pipeline);
        return Promise.resolve(
          stages.includes('$payments.method')
            ? [{ _id: 'CASH', amount: 30, count: 1 }]
            : [{ _id: 'CASH', amount: 5, count: 1 }],
        );
      }),
    };
    const workOrderPaymentModel = {
      aggregate: jest.fn((pipeline: unknown[]) => {
        const stages = JSON.stringify(pipeline);
        return Promise.resolve(
          stages.includes('$refunds.method')
            ? [{ _id: 'TRANSFER', amount: 10, count: 1 }]
            : [{ _id: 'CASH', amount: 100, count: 1 }],
        );
      }),
    };
    const productModel = { find: jest.fn() };
    const taskModel = { aggregate: jest.fn().mockResolvedValue([]) };
    const unusedModel = {};
    const repository = new OperationsRepository(
      invoiceModel as any,
      productModel as any,
      taskModel as any,
      workOrderPaymentModel as any,
      unusedModel as any,
      unusedModel as any,
      unusedModel as any,
      unusedModel as any,
      unusedModel as any,
    );

    const report = await repository.getDailyReport(
      new Date('2026-11-17T00:00:00.000Z'),
      new Date('2026-11-18T00:00:00.000Z'),
    );

    expect(report.receipts).toEqual({
      totalReceived: 130,
      byMethod: expect.objectContaining({ CASH: 130 }),
      paymentCount: 2,
    });
    expect(report.refunds).toEqual({
      totalRefunded: 15,
      byMethod: expect.objectContaining({ CASH: 5, TRANSFER: 10 }),
      unclassifiedRefunds: 0,
    });
    expect(report.cashDrawer).toEqual({
      cashPayments: 130,
      cashRefunds: 5,
      unclassifiedRefunds: 0,
    });
  });

  it('keeps scheduled appointments separate from vehicles that physically checked in', async () => {
    const appointmentCount = jest.fn((filter: Record<string, unknown>) => {
      if (filter['queueDate']) return Promise.resolve(4);
      if (filter['appointmentType'] === 'CUSTOMER_APPOINTMENT')
        return Promise.resolve(2);
      if (
        filter['appointmentType'] === 'VEHICLE_DROPOFF' &&
        filter['status'] === 'BOOKED'
      )
        return Promise.resolve(3);
      if (filter['appointmentType'] === 'VEHICLE_DROPOFF')
        return Promise.resolve(5);
      if (filter['appointmentType'] === 'VEHICLE_PICKUP')
        return Promise.resolve(1);
      return Promise.resolve(8);
    });
    const appointmentModel = {
      countDocuments: appointmentCount,
      find: () => ({
        sort: () => ({
          limit: () => ({
            select: () => ({ lean: async () => [] }),
          }),
        }),
      }),
    };
    const workOrderModel = {
      countDocuments: jest.fn((filter: Record<string, unknown>) => {
        if (filter['expectedFinishDate']) return Promise.resolve(2);
        const status = filter['status'] as
          | { $nin?: string[] }
          | string
          | undefined;
        if (typeof status === 'string') return Promise.resolve(1);
        if (status?.$nin?.includes('READY_DELIVERY')) return Promise.resolve(6);
        return Promise.resolve(0);
      }),
      find: () => ({
        sort: () => ({
          limit: () => ({
            select: () => ({
              populate: () => ({ lean: async () => [] }),
            }),
          }),
        }),
      }),
    };
    const repository = new OperationsRepository(
      {} as any,
      {} as any,
      { countDocuments: jest.fn().mockResolvedValue(3) } as any,
      {} as any,
      appointmentModel as any,
      workOrderModel as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const dashboard = await repository.getHomeDashboard(
      new Date('2026-11-23T00:00:00.000+07:00'),
      new Date('2026-11-24T00:00:00.000+07:00'),
      '2026-11-23',
      {
        id: 'admin-id',
        publicId: 'admin',
        email: 'admin@example.com',
        firstname: 'Admin',
        lastname: 'One',
        role: EUserRole.Admin,
        activeFlag: true,
        permissions: [],
      },
    );

    expect(dashboard.shared.appointments.scheduledTotal).toBe(8);
    expect(dashboard.shared.appointments.waitingForCheckIn).toBe(3);
    expect(dashboard.shared.arrivals.checkedInToday).toBe(4);
    expect(appointmentCount).toHaveBeenCalledWith(
      expect.objectContaining({ queueDate: '2026-11-23' }),
    );
  });
});
