import { WorkOrderService } from 'src/routes/work-order/services/work-order.service';
import { EWorkOrderStatus } from 'src/routes/work-order/enums/work-order.enum';

describe('WorkOrderService advisor validation', () => {
  it('rejects an inactive or non-advisor user before creating a work order', async () => {
    const usersRepository = {
      getUserById: jest
        .fn()
        .mockResolvedValue({ role: 'MEC', activeFlag: true }),
    };
    const service = new WorkOrderService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      usersRepository as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await expect(
      service.createWorkOrder(
        { advisor: '507f1f77bcf86cd799439011' } as any,
        { id: 'staff-id' } as any,
        {} as any,
      ),
    ).rejects.toThrow('Business Exception');
  });
});

describe('WorkOrderService create and edit guards (F-025, F-026)', () => {
  const user = { id: 'staff-id', publicId: 'staff-1' } as any;
  const vehicleId = '507f1f77bcf86cd799439012';
  const currentOwner = {
    customerId: 'customer-1',
    firstname: 'Somchai',
    lastname: 'Jaidee',
    phoneNumber: '0812345678',
  };
  const build = (
    overrides: {
      vehicleExists?: boolean;
      openWorkOrderNo?: string | null;
      createError?: unknown;
      status?: EWorkOrderStatus;
      updated?: unknown;
    } = {},
  ) => {
    const session = {
      withTransaction: jest.fn((fn: () => Promise<unknown>) => fn()),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const workOrders = {
      findOpenWorkOrderNoByVehicleId: jest
        .fn()
        .mockResolvedValue(overrides.openWorkOrderNo ?? null),
      createWorkOrder: overrides.createError
        ? jest.fn().mockRejectedValue(overrides.createError)
        : jest.fn().mockResolvedValue({
            workOrderNo: 'WO-NEW',
            vehicleId: { toString: () => vehicleId },
          }),
      getByWorkOrderNo: jest.fn().mockResolvedValue({
        workOrderNo: 'WO-1',
        status: overrides.status ?? EWorkOrderStatus.IN_PROGRESS,
      }),
      updateWorkOrder: jest
        .fn()
        .mockResolvedValue(
          'updated' in overrides ? overrides.updated : { workOrderNo: 'WO-1' },
        ),
    };
    const vehicles = {
      findOwnerById: jest
        .fn()
        .mockResolvedValue(
          overrides.vehicleExists === false ? null : currentOwner,
        ),
      updateStatusById: jest.fn().mockResolvedValue({ id: vehicleId }),
    };
    const documentNo = { generate: jest.fn().mockResolvedValue('WO-NEW') };
    const service = new WorkOrderService(
      workOrders as any,
      documentNo as any,
      {} as any,
      {} as any,
      vehicles as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { startSession: jest.fn().mockResolvedValue(session) } as any,
      {} as any,
      {} as any,
    );
    return { service, session, workOrders, vehicles };
  };
  const create = (service: WorkOrderService) =>
    service.createWorkOrder({ vehicleId } as any, user);

  it('creates the work order and syncs the vehicle in one transaction', async () => {
    const { service, session, workOrders, vehicles } = build();

    await create(service);

    expect(session.withTransaction).toHaveBeenCalled();
    expect(workOrders.createWorkOrder).toHaveBeenCalledWith(
      expect.anything(),
      'WO-NEW',
      user,
      session,
      { ownerSnapshot: currentOwner },
    );
    expect(vehicles.updateStatusById).toHaveBeenCalledWith(
      vehicleId,
      expect.anything(),
      'staff-1',
      session,
    );
    expect(session.endSession).toHaveBeenCalled();
  });

  it('returns 404 and inserts nothing for an unknown vehicle', async () => {
    const { service, workOrders } = build({ vehicleExists: false });

    await expect(create(service)).rejects.toMatchObject({
      resultCode: '4040',
      status: 404,
    });
    expect(workOrders.createWorkOrder).not.toHaveBeenCalled();
  });

  it('refuses a second open work order for the same vehicle', async () => {
    const { service, workOrders } = build({ openWorkOrderNo: 'WO-OPEN' });

    await expect(create(service)).rejects.toMatchObject({
      resultCode: '4090',
      status: 409,
      response: {
        developerMessage: expect.stringContaining('WO-OPEN'),
      },
    });
    expect(workOrders.createWorkOrder).not.toHaveBeenCalled();
  });

  it('maps a duplicate key from the unique index to 409', async () => {
    const { service } = build({ createError: { code: 11000 } });

    await expect(create(service)).rejects.toMatchObject({
      resultCode: '4090',
      status: 409,
    });
  });

  it.each([EWorkOrderStatus.COMPLETED, EWorkOrderStatus.CANCELLED])(
    'refuses to edit a %s work order (409)',
    async (status) => {
      const { service, workOrders } = build({ status });

      await expect(
        service.updateWorkOrder('WO-1', { mileage: 1 } as any, user),
      ).rejects.toMatchObject({ resultCode: '4090', status: 409 });
      expect(workOrders.updateWorkOrder).not.toHaveBeenCalled();
    },
  );

  it('returns 409 when the work order closes while the edit is in flight', async () => {
    const { service } = build({ updated: null });

    await expect(
      service.updateWorkOrder('WO-1', { mileage: 1 } as any, user),
    ).rejects.toMatchObject({ resultCode: '4090', status: 409 });
  });
});

describe('WorkOrderService mechanic work order filter', () => {
  it('always limits mechanics to their assigned work orders before pagination', async () => {
    const orders = {
      findAllWithPaginated: jest.fn().mockResolvedValue({ data: [], total: 0 }),
    };
    const tasks = {
      getAssignedWorkOrderNos: jest.fn().mockResolvedValue(['WO-1', 'WO-2']),
      getByWorkOrderNos: jest.fn().mockResolvedValue([]),
    };
    const service = new WorkOrderService(
      orders as any,
      {} as any,
      tasks as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const mechanic = { role: 'MEC', id: 'mechanic-id' } as any;

    await service.getWorkOrdersWithPagination(
      { page: 2, limit: 10, myOnly: 'true' },
      null as any,
      mechanic,
    );
    expect(tasks.getAssignedWorkOrderNos).toHaveBeenCalledWith('mechanic-id');
    expect(orders.findAllWithPaginated).toHaveBeenLastCalledWith(
      { page: 2, limit: 10, skip: 10 },
      expect.objectContaining({ myOnly: 'true' }),
      null,
      ['WO-1', 'WO-2'],
    );

    // Without myOnly a mechanic is still scoped: mechanics must not browse
    // other customers' work orders.
    await service.getWorkOrdersWithPagination(
      { page: 1, limit: 10 },
      null as any,
      mechanic,
    );
    expect(orders.findAllWithPaginated).toHaveBeenLastCalledWith(
      { page: 1, limit: 10, skip: 0 },
      expect.anything(),
      null,
      ['WO-1', 'WO-2'],
    );
  });
});

describe('WorkOrderService delivery refund guard', () => {
  it('blocks vehicle delivery while an excess prepayment remains unrefunded', async () => {
    const workOrderRepository = {
      markDelivered: jest.fn(),
    };
    const invoiceRepository = {
      findByWorkOrderId: jest.fn().mockResolvedValue({ status: 'PAID' }),
      findByWorkOrderNo: jest.fn().mockResolvedValue(null),
    };
    const workOrderPaymentRepository = {
      findByWorkOrderNo: jest.fn().mockResolvedValue([
        {
          amount: 1200,
          allocatedAmount: 1000,
          refundedAmount: 100,
        },
      ]),
    };
    const service = new WorkOrderService(
      workOrderRepository as any,
      {} as any,
      {
        getByWorkOrderNo: jest.fn().mockResolvedValue([]),
        hasPendingAdditionalProblems: jest.fn().mockResolvedValue(false),
      } as any,
      invoiceRepository as any,
      {} as any,
      {} as any,
      workOrderPaymentRepository as any,
      { getPartIssueByWorkOrderNo: jest.fn().mockResolvedValue([]) } as any,
      { getUserById: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
    );
    jest.spyOn(service, 'getWorkOrderByNo').mockResolvedValue({
      _id: { toString: () => 'work-order-id' },
      workOrderNo: 'WO-1',
      status: 'READY_DELIVERY',
      billingExempt: false,
    } as any);

    await expect(
      service.deliverWorkOrder(
        'WO-1',
        { publicId: 'staff-1' } as any,
        'pickup-1',
      ),
    ).rejects.toThrow('Business Exception');

    expect(workOrderRepository.markDelivered).not.toHaveBeenCalled();
  });

  it('allows delivery after the surplus has been fully carried as customer credit', async () => {
    const workOrderRepository = {
      markDelivered: jest.fn().mockResolvedValue({ status: 'COMPLETED' }),
    };
    const invoiceRepository = {
      findByWorkOrderId: jest.fn().mockResolvedValue(null),
      findByWorkOrderNo: jest.fn().mockResolvedValue({ status: 'PAID' }),
    };
    const customersVehicleRepository = {
      updateStatusById: jest.fn().mockResolvedValue(true),
    };
    const serviceHistoryRepository = {
      findByWorkOrder: jest.fn().mockResolvedValue({ _id: 'history-id' }),
    };
    const workOrderPaymentRepository = {
      findByWorkOrderNo: jest.fn().mockResolvedValue([
        {
          amount: 1200,
          allocatedAmount: 1000,
          refundedAmount: 0,
          creditedAmount: 200,
        },
      ]),
    };
    const service = new WorkOrderService(
      workOrderRepository as any,
      {} as any,
      {
        getByWorkOrderNo: jest.fn().mockResolvedValue([]),
        hasPendingAdditionalProblems: jest.fn().mockResolvedValue(false),
      } as any,
      invoiceRepository as any,
      customersVehicleRepository as any,
      serviceHistoryRepository as any,
      workOrderPaymentRepository as any,
      { getPartIssueByWorkOrderNo: jest.fn().mockResolvedValue([]) } as any,
      { getUserById: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
    );
    jest.spyOn(service, 'getWorkOrderByNo').mockResolvedValue({
      _id: { toString: () => 'work-order-id' },
      workOrderNo: 'WO-1',
      status: 'READY_DELIVERY',
      billingExempt: false,
      vehicleId: 'vehicle-id',
    } as any);

    await service.deliverWorkOrder(
      'WO-1',
      { id: 'staff-id', publicId: 'staff-1' } as any,
      'pickup-1',
    );

    expect(workOrderRepository.markDelivered).toHaveBeenCalled();
  });

  it('records service history and closes billing-exempt warranty work without an invoice', async () => {
    const workOrderRepository = {
      markDelivered: jest.fn().mockResolvedValue({ status: 'COMPLETED' }),
    };
    const invoiceRepository = {
      findByWorkOrderId: jest.fn().mockResolvedValue(null),
      findByWorkOrderNo: jest.fn().mockResolvedValue(null),
    };
    const customersVehicleRepository = {
      updateStatusById: jest.fn().mockResolvedValue(true),
    };
    const serviceHistoryRepository = {
      findByWorkOrder: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({}),
    };
    const workOrderPaymentRepository = {
      findByWorkOrderNo: jest.fn().mockResolvedValue([]),
    };
    const service = new WorkOrderService(
      workOrderRepository as any,
      {} as any,
      {
        getByWorkOrderNo: jest.fn().mockResolvedValue([]),
        hasPendingAdditionalProblems: jest.fn().mockResolvedValue(false),
        getServiceHistoryTasksByWorkOrderNos: jest.fn().mockResolvedValue([
          {
            title: 'เปลี่ยนผ้าเบรก',
            mechanics: [{ mechanicName: 'ช่างสมชาย' }],
          },
        ]),
      } as any,
      invoiceRepository as any,
      customersVehicleRepository as any,
      serviceHistoryRepository as any,
      workOrderPaymentRepository as any,
      {
        getPartIssueByWorkOrderNo: jest.fn().mockResolvedValue([
          {
            status: 'ISSUED',
            items: [{ productName: 'Warranty brake pad', issuedQty: 1 }],
          },
        ]),
      } as any,
      { getUserById: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const workOrderId = { toString: () => 'warranty-work-order-id' };
    const user = { id: 'staff-id', publicId: 'staff-1' };
    jest.spyOn(service, 'getWorkOrderByNo').mockResolvedValue({
      _id: workOrderId,
      workOrderNo: 'WO-WARRANTY-1',
      status: 'READY_DELIVERY',
      billingExempt: true,
      vehicleId: 'vehicle-id',
      mileage: 12000,
    } as any);

    await service.deliverWorkOrder('WO-WARRANTY-1', user as any, 'pickup-1');

    expect(workOrderRepository.markDelivered).toHaveBeenCalled();
    const historyPayload = serviceHistoryRepository.create.mock.calls[0][0];
    expect(historyPayload).toEqual(
      expect.objectContaining({
        workOrderNo: 'WO-WARRANTY-1',
        vehicleId: 'vehicle-id',
        totalAmount: 0,
        items: [
          { description: 'เปลี่ยนผ้าเบรก', quantity: 1, amount: 0 },
          { description: 'Warranty brake pad', quantity: 1, amount: 0 },
        ],
        mechanicNames: ['ช่างสมชาย'],
      }),
    );
    expect(historyPayload).not.toHaveProperty('invoiceId');
  });
});

describe('WorkOrderService additional-problem hold guard', () => {
  it('can return a resolved hold to QC rework', () => {
    const service = Object.create(
      WorkOrderService.prototype,
    ) as WorkOrderService;

    expect(() =>
      (service as any).validateStatusTransition(
        EWorkOrderStatus.HOLD,
        EWorkOrderStatus.REWORK,
      ),
    ).not.toThrow();
  });

  it.each([
    [EWorkOrderStatus.HOLD, EWorkOrderStatus.IN_PROGRESS],
    [EWorkOrderStatus.HOLD, EWorkOrderStatus.REWORK],
    [
      EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL,
      EWorkOrderStatus.IN_PROGRESS,
    ],
    [EWorkOrderStatus.WAITING_ADDITIONAL_APPROVAL, EWorkOrderStatus.REWORK],
  ])(
    'does not resume %s as %s while an additional problem is pending',
    async (currentStatus, nextStatus) => {
      const workOrderRepository = { updateStatus: jest.fn() };
      const taskRepository = {
        hasPendingAdditionalProblems: jest.fn().mockResolvedValue(true),
      };
      const service = new WorkOrderService(
        workOrderRepository as any,
        {} as any,
        taskRepository as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );
      jest.spyOn(service, 'getWorkOrderByNo').mockResolvedValue({
        workOrderNo: 'WO-1',
        status: currentStatus,
      } as any);

      await expect(
        service.updateStatus('WO-1', nextStatus, {
          publicId: 'staff-1',
        } as any),
      ).rejects.toThrow('Business Exception');
      expect(taskRepository.hasPendingAdditionalProblems).toHaveBeenCalledWith(
        'WO-1',
        undefined,
      );
      expect(workOrderRepository.updateStatus).not.toHaveBeenCalled();
    },
  );
});

describe('WorkOrderService completed delivery recovery', () => {
  it('backfills service history when a completed pickup is retried', async () => {
    const invoice = {
      _id: 'invoice-id',
      items: [{ description: 'Oil change', quantity: 1, totalAmount: 300 }],
      grandTotal: 300,
    };
    const historyRepository = {
      findByWorkOrder: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ workOrderNo: 'WO-1' }),
    };
    const service = new WorkOrderService(
      {} as any,
      {} as any,
      {
        getServiceHistoryTasksByWorkOrderNos: jest.fn().mockResolvedValue([]),
      } as any,
      {
        findByWorkOrderId: jest.fn().mockResolvedValue(invoice),
        findByWorkOrderNo: jest.fn().mockResolvedValue(null),
      } as any,
      {} as any,
      historyRepository as any,
      {} as any,
      { getPartIssueByWorkOrderNo: jest.fn().mockResolvedValue([]) } as any,
      { getUserById: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const workOrder = {
      _id: { toString: () => 'work-order-id' },
      workOrderNo: 'WO-1',
      status: 'COMPLETED',
      pickupAppointmentId: 'pickup-1',
      vehicleId: 'vehicle-id',
      mileage: 12000,
    };
    jest.spyOn(service, 'getWorkOrderByNo').mockResolvedValue(workOrder as any);

    await service.deliverWorkOrder(
      'WO-1',
      { publicId: 'staff-1' } as any,
      'pickup-1',
    );

    expect(historyRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        workOrderNo: 'WO-1',
        invoiceId: 'invoice-id',
        items: [{ description: 'Oil change', quantity: 1, amount: 300 }],
        mechanicNames: [],
        totalAmount: 300,
      }),
      expect.anything(),
      undefined,
    );
  });
});

describe('WorkOrderService pending parts delivery guard', () => {
  it('blocks delivery while a part request is unresolved', async () => {
    const workOrderRepository = { markDelivered: jest.fn() };
    const invoiceRepository = {
      findByWorkOrderId: jest.fn().mockResolvedValue({ status: 'PAID' }),
      findByWorkOrderNo: jest.fn().mockResolvedValue(null),
    };
    const service = new WorkOrderService(
      workOrderRepository as any,
      {} as any,
      {
        getByWorkOrderNo: jest.fn().mockResolvedValue([]),
        hasPendingAdditionalProblems: jest.fn().mockResolvedValue(false),
      } as any,
      invoiceRepository as any,
      {} as any,
      {} as any,
      { findByWorkOrderNo: jest.fn().mockResolvedValue([]) } as any,
      {
        getPartIssueByWorkOrderNo: jest
          .fn()
          .mockResolvedValue([{ status: 'REQUESTED' }]),
      } as any,
      { getUserById: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
    );
    jest.spyOn(service, 'getWorkOrderByNo').mockResolvedValue({
      _id: { toString: () => 'work-order-id' },
      workOrderNo: 'WO-1',
      status: 'READY_DELIVERY',
      billingExempt: false,
    } as any);

    await expect(
      service.deliverWorkOrder(
        'WO-1',
        { publicId: 'staff-1' } as any,
        'pickup-1',
      ),
    ).rejects.toThrow('Business Exception');
    expect(workOrderRepository.markDelivered).not.toHaveBeenCalled();
  });
});

describe('WorkOrderService QC task guard', () => {
  it('blocks QC while any additional problem remains pending', async () => {
    const workOrderRepository = { updateStatus: jest.fn() };
    const taskRepository = {
      hasPendingAdditionalProblems: jest.fn().mockResolvedValue(true),
      getByWorkOrderNo: jest.fn().mockResolvedValue([]),
    };
    const service = new WorkOrderService(
      workOrderRepository as any,
      {} as any,
      taskRepository as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    jest.spyOn(service, 'getWorkOrderByNo').mockResolvedValue({
      _id: { toString: () => 'work-order-id' },
      workOrderNo: 'WO-1',
      status: 'IN_PROGRESS',
    } as any);

    await expect(
      service.updateStatus(
        'WO-1',
        'WAITING_QC' as any,
        { publicId: 'staff-1' } as any,
      ),
    ).rejects.toThrow('Business Exception');
    expect(workOrderRepository.updateStatus).not.toHaveBeenCalled();
  });

  it('blocks a direct transition to QC while required repair tasks remain unfinished', async () => {
    const workOrderRepository = { updateStatus: jest.fn() };
    const taskRepository = {
      getByWorkOrderNo: jest
        .fn()
        .mockResolvedValue([
          { status: 'IN_PROGRESS', taskType: 'EXECUTION', isRequired: true },
        ]),
      hasPendingAdditionalProblems: jest.fn().mockResolvedValue(false),
    };
    const service = new WorkOrderService(
      workOrderRepository as any,
      {} as any,
      taskRepository as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { getUserById: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
    );
    jest.spyOn(service, 'getWorkOrderByNo').mockResolvedValue({
      _id: { toString: () => 'work-order-id' },
      workOrderNo: 'WO-1',
      status: 'IN_PROGRESS',
      vehicleId: 'vehicle-id',
    } as any);

    await expect(
      service.updateStatus(
        'WO-1',
        'WAITING_QC' as any,
        { publicId: 'staff-1' } as any,
      ),
    ).rejects.toThrow('Business Exception');

    expect(workOrderRepository.updateStatus).not.toHaveBeenCalled();
  });

  it('blocks warranty delivery while required repair tasks remain unfinished', async () => {
    const workOrderRepository = { markDelivered: jest.fn() };
    const taskRepository = {
      getByWorkOrderNo: jest
        .fn()
        .mockResolvedValue([
          { status: 'WAITING', taskType: 'EXECUTION', isRequired: true },
        ]),
      hasPendingAdditionalProblems: jest.fn().mockResolvedValue(false),
    };
    const service = new WorkOrderService(
      workOrderRepository as any,
      {} as any,
      taskRepository as any,
      {
        findByWorkOrderId: jest.fn().mockResolvedValue(null),
        findByWorkOrderNo: jest.fn().mockResolvedValue(null),
      } as any,
      {} as any,
      {} as any,
      { findByWorkOrderNo: jest.fn().mockResolvedValue([]) } as any,
      { getPartIssueByWorkOrderNo: jest.fn().mockResolvedValue([]) } as any,
      { getUserById: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
    );
    jest.spyOn(service, 'getWorkOrderByNo').mockResolvedValue({
      _id: { toString: () => 'work-order-id' },
      workOrderNo: 'WO-WARRANTY-1',
      status: 'READY_DELIVERY',
      billingExempt: true,
      vehicleId: 'vehicle-id',
    } as any);

    await expect(
      service.deliverWorkOrder(
        'WO-WARRANTY-1',
        { publicId: 'staff-1' } as any,
        'pickup-1',
      ),
    ).rejects.toThrow('Business Exception');

    expect(workOrderRepository.markDelivered).not.toHaveBeenCalled();
  });
});

describe('WorkOrderService cancel and delete (F-023, F-022)', () => {
  const reservedIssue = {
    issueNo: 'PI-1',
    status: 'RESERVED',
    items: [
      {
        productId: 'part-1',
        sku: 'BP-1',
        productName: 'Brake pad',
        requestedQty: 2,
        reservedQty: 2,
        issuedQty: 0,
        returnedQty: 0,
        reason: 'NORMAL',
        isAdditionalCharge: false,
        unitPrice: 100,
      },
    ],
  };

  const build = (
    overrides: {
      issues?: unknown[];
      invoice?: unknown;
      voidedInvoice?: unknown;
      prepayments?: unknown[];
    } = {},
  ) => {
    const session = {
      withTransaction: jest.fn(async (callback: () => Promise<unknown>) =>
        callback(),
      ),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const mocks = {
      workOrders: {
        getByWorkOrderNo: jest.fn().mockResolvedValue({
          _id: { toString: () => 'wo-id' },
          workOrderNo: 'WO-1',
          status: 'IN_PROGRESS',
          vehicleId: 'vehicle-1',
        }),
        updateStatus: jest.fn().mockResolvedValue({ status: 'CANCELLED' }),
        softDeleteByWorkOrderNo: jest
          .fn()
          .mockResolvedValue({ isDeleted: true }),
      },
      tasks: { getByWorkOrderNo: jest.fn().mockResolvedValue([]) },
      invoices: {
        findByWorkOrderId: jest
          .fn()
          .mockResolvedValue(overrides.invoice ?? null),
        findByWorkOrderNo: jest.fn().mockResolvedValue(null),
        findVoidedByWorkOrderId: jest
          .fn()
          .mockResolvedValue(overrides.voidedInvoice ?? null),
      },
      vehicles: { updateStatusById: jest.fn().mockResolvedValue({}) },
      payments: {
        findByWorkOrderNo: jest
          .fn()
          .mockResolvedValue(overrides.prepayments ?? []),
      },
      partIssues: {
        getPartIssueByWorkOrderNo: jest
          .fn()
          .mockResolvedValue(overrides.issues ?? [reservedIssue]),
        cancel: jest.fn().mockResolvedValue({ status: 'CANCELLED' }),
      },
      quotations: { cancelOpenByWorkOrderId: jest.fn().mockResolvedValue(1) },
      stock: { releaseReservation: jest.fn().mockResolvedValue({}) },
    };
    const service = new WorkOrderService(
      mocks.workOrders as any,
      {} as any,
      mocks.tasks as any,
      mocks.invoices as any,
      mocks.vehicles as any,
      {} as any,
      mocks.payments as any,
      mocks.partIssues as any,
      {} as any,
      { startSession: jest.fn().mockResolvedValue(session) } as any,
      mocks.quotations as any,
      mocks.stock as any,
    );
    return { service, mocks };
  };
  const user = { publicId: 'adm-1', role: 'ADM' } as any;

  it('releases reservations, cancels open part issues and quotations', async () => {
    const { service, mocks } = build();

    await service.updateStatus('WO-1', EWorkOrderStatus.CANCELLED, user);

    expect(mocks.stock.releaseReservation).toHaveBeenCalledWith(
      'part-1',
      expect.objectContaining({ quantity: 2, referenceId: 'PI-1' }),
      user,
      expect.anything(),
    );
    expect(mocks.partIssues.cancel.mock.calls[0][1].items[0].reservedQty).toBe(
      0,
    );
    expect(mocks.quotations.cancelOpenByWorkOrderId).toHaveBeenCalledWith(
      'wo-id',
      user,
      expect.anything(),
    );
    expect(mocks.workOrders.updateStatus).toHaveBeenCalledWith(
      'wo-id',
      EWorkOrderStatus.IN_PROGRESS,
      EWorkOrderStatus.CANCELLED,
      user,
      expect.anything(),
    );
  });

  it('allows cancelling once issued parts were all returned', async () => {
    const returned = {
      ...reservedIssue,
      status: 'ISSUED',
      items: [
        {
          ...reservedIssue.items[0],
          reservedQty: 0,
          issuedQty: 2,
          returnedQty: 2,
        },
      ],
    };
    const { service, mocks } = build({ issues: [returned] });

    await service.cancelWorkOrder('WO-1', user);

    expect(mocks.partIssues.cancel).not.toHaveBeenCalled();
    expect(mocks.workOrders.updateStatus).toHaveBeenCalled();
  });

  it.each([
    [
      'parts are still issued',
      {
        issues: [
          {
            ...reservedIssue,
            status: 'ISSUED',
            items: [
              { ...reservedIssue.items[0], reservedQty: 0, issuedQty: 1 },
            ],
          },
        ],
      },
    ],
    ['an invoice is active', { invoice: { status: 'ISSUED' } }],
    [
      'a prepayment is not refunded or credited',
      { prepayments: [{ amount: 500, allocatedAmount: 0 }] },
    ],
  ])('refuses while %s', async (_label, overrides) => {
    const { service, mocks } = build(overrides);

    await expect(service.cancelWorkOrder('WO-1', user)).rejects.toMatchObject({
      resultCode: '4009',
    });
    expect(mocks.stock.releaseReservation).not.toHaveBeenCalled();
    expect(mocks.workOrders.updateStatus).not.toHaveBeenCalled();
  });

  it('deletes an untouched work order by number and releases reservations', async () => {
    const { service, mocks } = build();

    await expect(service.deleteWorkOrder('WO-1', user)).resolves.toEqual({
      success: true,
    });
    expect(mocks.stock.releaseReservation).toHaveBeenCalled();
    expect(mocks.workOrders.softDeleteByWorkOrderNo).toHaveBeenCalledWith(
      'WO-1',
      user,
      expect.anything(),
    );
  });

  it.each([
    [
      'parts were issued, even if returned',
      {
        issues: [
          {
            ...reservedIssue,
            status: 'ISSUED',
            items: [
              {
                ...reservedIssue.items[0],
                reservedQty: 0,
                issuedQty: 1,
                returnedQty: 1,
              },
            ],
          },
        ],
      },
    ],
    ['a voided invoice exists', { voidedInvoice: { status: 'VOID' } }],
    [
      'a prepayment was recorded, even if refunded',
      { prepayments: [{ amount: 500, refundedAmount: 500 }] },
    ],
  ])('refuses to delete when %s (409)', async (_label, overrides) => {
    const { service, mocks } = build(overrides);

    await expect(service.deleteWorkOrder('WO-1', user)).rejects.toMatchObject({
      resultCode: '4090',
      status: 409,
    });
    expect(mocks.workOrders.softDeleteByWorkOrderNo).not.toHaveBeenCalled();
    expect(mocks.stock.releaseReservation).not.toHaveBeenCalled();
  });
});

describe('WorkOrderService conditional status write (F-024)', () => {
  const buildService = (updateResult: unknown) => {
    const workOrderRepository = {
      updateStatus: jest.fn().mockResolvedValue(updateResult),
    };
    const vehicles = { updateStatusById: jest.fn().mockResolvedValue(true) };
    const service = new WorkOrderService(
      workOrderRepository as any,
      {} as any,
      { hasPendingAdditionalProblems: jest.fn() } as any,
      {} as any,
      vehicles as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    jest.spyOn(service, 'getWorkOrderByNo').mockResolvedValue({
      _id: 'wo-id',
      workOrderNo: 'WO-1',
      status: EWorkOrderStatus.REWORK,
      vehicleId: 'vehicle-id',
    } as any);
    return { service, workOrderRepository };
  };

  it('writes only over the status it validated', async () => {
    const { service, workOrderRepository } = buildService({
      status: EWorkOrderStatus.HOLD,
    });

    await service.updateStatus('WO-1', EWorkOrderStatus.HOLD, {
      publicId: 'staff-1',
    } as any);

    expect(workOrderRepository.updateStatus).toHaveBeenCalledWith(
      'wo-id',
      EWorkOrderStatus.REWORK,
      EWorkOrderStatus.HOLD,
      expect.anything(),
      undefined,
    );
  });

  it('answers 409 when another request changed the status first', async () => {
    const { service } = buildService(null);

    await expect(
      service.updateStatus('WO-1', EWorkOrderStatus.HOLD, {
        publicId: 'staff-1',
      } as any),
    ).rejects.toMatchObject({ resultCode: '4090', status: 409 });
  });
});

describe('WorkOrderService list progress (F-058)', () => {
  it('loads tasks for the whole page in one query', async () => {
    const orders = {
      findAllWithPaginated: jest.fn().mockResolvedValue({
        data: [{ workOrderNo: 'WO-1' }, { workOrderNo: 'WO-2' }],
        total: 2,
      }),
    };
    const tasks = {
      getByWorkOrderNo: jest.fn(),
      getByWorkOrderNos: jest.fn().mockResolvedValue([
        { workOrderNo: 'WO-1', status: 'FINISHED', progress: 100 },
        { workOrderNo: 'WO-1', status: 'IN_PROGRESS', progress: 0 },
      ]),
    };
    const service = new WorkOrderService(
      orders as any,
      {} as any,
      tasks as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const result = await service.getWorkOrdersWithPagination(
      { page: 1, limit: 10 } as any,
      null as any,
      { role: 'ADM' } as any,
    );

    expect(tasks.getByWorkOrderNos).toHaveBeenCalledTimes(1);
    expect(tasks.getByWorkOrderNos).toHaveBeenCalledWith(['WO-1', 'WO-2']);
    expect(tasks.getByWorkOrderNo).not.toHaveBeenCalled();
    expect(result.data.map((row) => row.taskSummary.totalTasks)).toEqual([
      2, 0,
    ]);
  });
});

describe('WorkOrderService advisor rule (F-012)', () => {
  const serviceWithAdvisor = (advisor: unknown) => {
    const users = { getUserById: jest.fn().mockResolvedValue(advisor) };
    const unused = {} as never;
    const service = new WorkOrderService(
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      users as never,
      unused,
      unused,
      unused,
    );
    return (id: string) =>
      (
        service as unknown as {
          validateAdvisor: (advisorId?: string) => Promise<void>;
        }
      ).validateAdvisor(id);
  };

  it('accepts an active system owner as advisor', async () => {
    const validate = serviceWithAdvisor({ role: 'SO', activeFlag: true });
    await expect(validate('so-id')).resolves.toBeUndefined();
  });

  it('names system owner, not service officer, when refusing', async () => {
    const validate = serviceWithAdvisor({ role: 'MEC', activeFlag: true });
    await expect(validate('mec-id')).rejects.toMatchObject({
      response: {
        developerMessage:
          'Advisor must be an active admin, manager or system owner',
      },
    });
  });
});
