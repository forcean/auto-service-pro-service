import type { AuthUser } from 'src/types/user.type';
import type { VehicleOwnershipRecord } from 'src/repository/customers-vehicle/customers-vehicle.schema';
import { CustomersVehicleService } from 'src/routes/vehicles-management/services/customers-vehicle.service';

describe('CustomersVehicleService service history', () => {
  it('shows the technicians who performed the work, including legacy histories without a snapshot', async () => {
    const serviceHistoryRepository = {
      findByVehicleId: jest.fn().mockResolvedValue([
        {
          _id: 'history-1',
          workOrderNo: 'WO-1',
          mechanicNames: ['Technician A'],
          workOrderId: {
            _id: 'work-order-1',
            advisorId: { firstname: 'Advisor' },
          },
          items: [{ description: 'Brake repair' }],
        },
        {
          _id: 'history-2',
          workOrderNo: 'WO-2',
          invoiceId: 'invoice-2',
          workOrderId: {
            _id: 'work-order-2',
            advisorId: { firstname: 'Advisor' },
          },
          items: [{ description: 'Oil change' }],
        },
      ]),
    };
    const taskRepository = {
      getServiceHistoryTasksByWorkOrderNos: jest.fn().mockResolvedValue([
        {
          workOrderNo: 'WO-2',
          mechanics: [
            { mechanicName: 'Technician B' },
            { mechanicName: 'Technician B' },
          ],
        },
      ]),
    };
    const service = new CustomersVehicleService(
      {} as any,
      {} as any,
      serviceHistoryRepository as any,
      {} as any,
      {} as any,
      taskRepository as any,
    );
    jest
      .spyOn(service as any, 'getVehicleContext')
      .mockResolvedValue({ vehicleId: 'vehicle-1' });

    const result = await service.getVehicleServiceHistory('AB-1234', 'Bangkok');

    expect(result.history.map((history) => history.mechanic)).toEqual([
      'Technician A',
      'Technician B',
    ]);
    expect(
      taskRepository.getServiceHistoryTasksByWorkOrderNos,
    ).toHaveBeenCalledWith(['WO-2']);
    expect(result.history[1].invoiceId).toBe('invoice-2');
  });

  it('keeps the latest available diagnostic result when the newest work order has no inspections', async () => {
    const workOrderRepository = {
      findByVehicleId: jest.fn().mockResolvedValue([
        {
          _id: 'work-order-new',
          workOrderNo: 'WO-NEW',
          status: 'COMPLETED',
          checkInDate: new Date('2026-11-20T10:00:00.000Z'),
          inspections: [],
        },
        {
          _id: 'work-order-old',
          workOrderNo: 'WO-OLD',
          status: 'COMPLETED',
          checkInDate: new Date('2026-11-19T10:00:00.000Z'),
          inspections: [
            {
              item: 'Engine oil',
              status: 'WARNING',
              remark: 'เปลี่ยนเร็ว ๆ นี้',
            },
          ],
        },
      ]),
    };
    const serviceHistoryRepository = {
      findByVehicleId: jest.fn().mockResolvedValue([]),
    };
    const service = new CustomersVehicleService(
      {} as any,
      workOrderRepository as any,
      serviceHistoryRepository as any,
      {} as any,
      {} as any,
      { getServiceHistoryTasksByWorkOrderNos: jest.fn() } as any,
    );
    jest
      .spyOn(service as any, 'getVehicleContext')
      .mockResolvedValue({ vehicleId: 'vehicle-1' });

    const result = await service.getVehicleOverview('AB-1234', 'NPT');

    expect(result.healthDiagnostics).toEqual([
      expect.objectContaining({
        name: 'Engine oil',
        status: 'DUE_SOON',
        note: 'เปลี่ยนเร็ว ๆ นี้',
      }),
    ]);
  });
});

describe('CustomersVehicleService intake roles (D7)', () => {
  const build = () => {
    const vehicles = {
      getVehicleByLicensePlate: jest.fn().mockResolvedValue({ id: 'v-1' }),
    };
    const service = new CustomersVehicleService(
      vehicles as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    return { service, vehicles };
  };

  it('lets sales register a vehicle (reaches the duplicate check)', async () => {
    const { service, vehicles } = build();

    await expect(
      service.createCustomersVehicle(
        { licensePlate: 'AB-1', province: 'Bangkok' } as any,
        { role: 'SAL' } as any,
      ),
    ).rejects.toMatchObject({ resultCode: expect.not.stringMatching('4030') });
    expect(vehicles.getVehicleByLicensePlate).toHaveBeenCalled();
  });

  it('refuses an accountant registering a vehicle', async () => {
    const { service, vehicles } = build();

    await expect(
      service.createCustomersVehicle(
        { licensePlate: 'AB-1', province: 'Bangkok' } as any,
        { role: 'ACC' } as any,
      ),
    ).rejects.toMatchObject({ resultCode: '4030' });
    expect(vehicles.getVehicleByLicensePlate).not.toHaveBeenCalled();
  });

  it('keeps vehicle deletion with SO and ADM only', async () => {
    const { service, vehicles } = build();

    await expect(
      service.deleteCustomerVehicleByLicensePlate(
        { role: 'SAL' } as any,
        'AB-1',
        'Bangkok',
      ),
    ).rejects.toMatchObject({ resultCode: '4030' });
    expect(vehicles.getVehicleByLicensePlate).not.toHaveBeenCalled();
  });
});

describe('CustomersVehicleService vehicle documents (D8)', () => {
  const build = () => {
    const documents = {
      findByVehicleId: jest.fn().mockResolvedValue([]),
      findContentById: jest.fn(),
    };
    const service = new CustomersVehicleService(
      {} as any,
      {} as any,
      {} as any,
      documents as any,
      {} as any,
      {} as any,
    );
    jest
      .spyOn(service as any, 'getVehicleContext')
      .mockResolvedValue({ vehicleId: 'vehicle-1' });
    return { service, documents };
  };

  it.each(['ACC', 'STC', 'MEC'])('refuses %s (403)', async (role) => {
    const { service, documents } = build();

    await expect(
      service.getVehicleDocuments('AB-1', 'Bangkok', { role } as any),
    ).rejects.toMatchObject({ resultCode: '4030', status: 403 });
    await expect(
      service.getVehicleDocumentContent('AB-1', 'Bangkok', 'doc-1', {
        role,
      } as any),
    ).rejects.toMatchObject({ resultCode: '4030' });
    expect(documents.findByVehicleId).not.toHaveBeenCalled();
    expect(documents.findContentById).not.toHaveBeenCalled();
  });

  it('lets sales list documents', async () => {
    const { service, documents } = build();

    await service.getVehicleDocuments('AB-1', 'Bangkok', {
      role: 'SAL',
    } as any);

    expect(documents.findByVehicleId).toHaveBeenCalledWith('vehicle-1');
  });
});

describe('CustomersVehicleService vehicle delete (F-038)', () => {
  const admin = { role: 'ADM', publicId: 'admin-1' } as AuthUser;
  const vehicleId = '507f1f77bcf86cd799439011';

  const build = (history: {
    workOrder?: boolean;
    serviceHistory?: boolean;
  }) => {
    const vehicles = {
      getVehicleByLicensePlate: jest
        .fn()
        .mockResolvedValue({ _id: vehicleId, licensePlate: 'AB-1' }),
      softDeleteById: jest.fn().mockResolvedValue(true),
    };
    const workOrders = {
      hasWorkOrderForVehicle: jest
        .fn()
        .mockResolvedValue(history.workOrder ?? false),
    };
    const serviceHistory = {
      existsByVehicleId: jest
        .fn()
        .mockResolvedValue(history.serviceHistory ?? false),
    };
    const service = new CustomersVehicleService(
      vehicles as any,
      workOrders as any,
      serviceHistory as any,
      {} as any,
      {} as any,
      {} as any,
    );
    return { service, vehicles };
  };

  it.each([
    ['a work order', { workOrder: true }],
    ['service history', { serviceHistory: true }],
  ])('keeps a vehicle that has %s (409)', async (_label, history) => {
    const { service, vehicles } = build(history);

    await expect(
      service.deleteCustomerVehicleByLicensePlate(admin, 'AB-1', 'BANGKOK'),
    ).rejects.toMatchObject({ resultCode: '4090', status: 409 });
    expect(vehicles.softDeleteById).not.toHaveBeenCalled();
  });

  it('soft-deletes a vehicle without history', async () => {
    const { service, vehicles } = build({});

    await service.deleteCustomerVehicleByLicensePlate(admin, 'AB-1', 'BANGKOK');

    expect(vehicles.softDeleteById).toHaveBeenCalledWith(vehicleId, 'admin-1');
  });

  it('answers 404 when the vehicle was deleted meanwhile', async () => {
    const { service, vehicles } = build({});
    vehicles.softDeleteById.mockResolvedValue(false);

    await expect(
      service.deleteCustomerVehicleByLicensePlate(admin, 'AB-1', 'BANGKOK'),
    ).rejects.toMatchObject({ resultCode: '4041' });
  });
});

describe('CustomersVehicleService ownership history (F-040)', () => {
  const sale = { role: 'SAL', publicId: 'sale-1' } as AuthUser;
  const oldOwnerId = '507f1f77bcf86cd799439021';
  const newOwnerId = '507f1f77bcf86cd799439022';

  const build = (newCustomerId: string) => {
    const vehicles = {
      getVehicleByLicensePlate: jest.fn().mockResolvedValue({
        _id: 'vehicle-1',
        customerId: oldOwnerId,
        firstname: 'Old',
        lastname: 'Owner',
        phoneNumber: '0811111111',
      }),
      updateCustomerVehicleByLicensePlate: jest
        .fn()
        .mockResolvedValue({ licensePlate: 'AB-1' }),
    };
    const customers = {
      resolveForVehicle: jest.fn().mockResolvedValue({ _id: newCustomerId }),
      vehicleSnapshot: jest.fn().mockReturnValue({ customerId: newCustomerId }),
    };
    const service = new CustomersVehicleService(
      vehicles as any,
      {} as any,
      {} as any,
      {} as any,
      customers as any,
      {} as any,
    );
    return { service, vehicles };
  };

  it('records the outgoing owner when the vehicle changes hands', async () => {
    const { service, vehicles } = build(newOwnerId);

    await service.updateCustomerVehicleByLicensePlate(
      sale,
      { customerId: newOwnerId } as any,
      'AB-1',
      'BANGKOK',
    );

    const previousOwner = vehicles.updateCustomerVehicleByLicensePlate.mock
      .calls[0][4] as VehicleOwnershipRecord;
    expect(previousOwner).toMatchObject({
      customerId: oldOwnerId,
      firstname: 'Old',
      phoneNumber: '0811111111',
      changedBy: 'sale-1',
    });
    expect(previousOwner.until).toBeInstanceOf(Date);
  });

  it('records nothing when the owner stays the same', async () => {
    const { service, vehicles } = build(oldOwnerId);

    await service.updateCustomerVehicleByLicensePlate(
      sale,
      { mileage: '1000' } as any,
      'AB-1',
      'BANGKOK',
    );

    expect(
      vehicles.updateCustomerVehicleByLicensePlate.mock.calls[0][4],
    ).toBeUndefined();
  });
});

describe('CustomersVehicleService duplicate plates (F-039)', () => {
  const sale = { role: 'SAL', publicId: 'sale-1' } as AuthUser;
  const dto = {
    licensePlate: 'AB-1',
    province: 'BANGKOK',
    status: 'PENDING',
  } as any;

  it('answers 409 when the unique index catches a concurrent duplicate', async () => {
    const vehicles = {
      getVehicleByLicensePlate: jest.fn().mockResolvedValue(null),
      createCustomerVehicle: jest.fn().mockRejectedValue({ code: 11000 }),
    };
    const customers = {
      resolveForVehicle: jest.fn().mockResolvedValue({ _id: 'customer-1' }),
      vehicleSnapshot: jest.fn().mockReturnValue({}),
    };
    const service = new CustomersVehicleService(
      vehicles as any,
      {} as any,
      {} as any,
      {} as any,
      customers as any,
      {} as any,
    );

    await expect(
      service.createCustomersVehicle(dto, sale),
    ).rejects.toMatchObject({ resultCode: '4090', status: 409 });
  });
});
