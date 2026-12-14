import { DEFAULT_WARRANTY_PERIOD_DAYS } from 'src/common/constants/warranty-policy.constant';
import { WarrantyClaimService } from 'src/routes/warranty-claim/services/warranty-claim.service';
import { EUserRole } from 'src/common/dto/roles.enum';

describe('WarrantyClaimService', () => {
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
  const claimId = '507f1f77bcf86cd799439011';
  const vehicleId = '507f1f77bcf86cd799439012';
  const futureExpiry = new Date('2099-01-01T00:00:00.000Z');

  const createService = (
    repositoryOverrides: Record<string, unknown> = {},
    workOrderOverrides: Record<string, unknown> = {},
  ) => {
    const session = {
      withTransaction: jest.fn(async (callback: () => Promise<unknown>) =>
        callback(),
      ),
      endSession: jest.fn().mockResolvedValue(undefined),
    };
    const connection = { startSession: jest.fn().mockResolvedValue(session) };
    const warrantyClaimRepository = {
      findById: jest.fn(),
      findAll: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      approve: jest.fn(),
      reject: jest.fn(),
      close: jest.fn(),
      ...repositoryOverrides,
    };
    const workOrderService = {
      getWorkOrderByNo: jest.fn(),
      getWorkOrderById: jest.fn(),
      createWarrantyWorkOrder: jest.fn(),
      ...workOrderOverrides,
    };
    const documentNoService = { generate: jest.fn() };

    return {
      service: new WarrantyClaimService(
        connection as any,
        warrantyClaimRepository as any,
        workOrderService as any,
        documentNoService as any,
      ),
      connection,
      session,
      warrantyClaimRepository,
      workOrderService,
      documentNoService,
    };
  };

  it('does not create a claim from a work order that is not completed', async () => {
    const { service, workOrderService, documentNoService } = createService();
    workOrderService.getWorkOrderByNo.mockResolvedValue({
      status: 'IN_PROGRESS',
    });

    await expect(
      service.create(
        {
          workOrderNo: 'WO-1',
          description: 'Rework needed',
          warrantyDays: 30,
        },
        manager,
      ),
    ).rejects.toMatchObject({ resultCode: '4001' });
    expect(documentNoService.generate).not.toHaveBeenCalled();
  });

  it('starts the warranty period on delivery rather than check-in', async () => {
    const deliveredAt = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const {
      service,
      workOrderService,
      warrantyClaimRepository,
      documentNoService,
    } = createService();
    workOrderService.getWorkOrderByNo.mockResolvedValue({
      _id: claimId,
      workOrderNo: 'WO-1',
      vehicleId,
      status: 'COMPLETED',
      checkInDate: new Date('2000-01-01T00:00:00.000Z'),
      deliveredAt,
    });
    documentNoService.generate.mockResolvedValue('WC2026000001');
    warrantyClaimRepository.create.mockImplementation(async (claim) => claim);

    const claim = await service.create(
      {
        workOrderNo: 'WO-1',
        description: 'Rework needed',
      },
      manager,
    );

    expect(warrantyClaimRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        warrantyDays: DEFAULT_WARRANTY_PERIOD_DAYS,
        createdAt: expect.any(Date),
        warrantyExpiresAt: new Date(
          deliveredAt.getTime() +
            DEFAULT_WARRANTY_PERIOD_DAYS * 24 * 60 * 60 * 1000,
        ),
      }),
      manager,
    );
    expect(claim.isWithinWarranty).toBe(true);
  });

  it('does not create a claim after its warranty has expired', async () => {
    const { service, workOrderService, documentNoService } = createService();
    workOrderService.getWorkOrderByNo.mockResolvedValue({
      status: 'COMPLETED',
      checkInDate: '2000-01-01T00:00:00.000Z',
    });

    await expect(
      service.create(
        {
          workOrderNo: 'WO-1',
          description: 'Rework needed',
          warrantyDays: 30,
        },
        manager,
      ),
    ).rejects.toMatchObject({ resultCode: '4001' });
    expect(documentNoService.generate).not.toHaveBeenCalled();
  });

  it('does not approve an open claim once its warranty has expired', async () => {
    const { service, warrantyClaimRepository, workOrderService, session } =
      createService();
    warrantyClaimRepository.findById.mockResolvedValue({
      _id: claimId,
      status: 'OPEN',
      warrantyExpiresAt: new Date('2000-01-01T00:00:00.000Z'),
      createdAt: new Date('2000-01-02T00:00:00.000Z'),
    });

    await expect(
      service.approve(claimId, { mileage: 100 }, manager),
    ).rejects.toMatchObject({ resultCode: '4001' });
    expect(workOrderService.createWarrantyWorkOrder).not.toHaveBeenCalled();
    expect(session.endSession).toHaveBeenCalled();
  });

  it('approves a claim filed before expiry even when the review happens after expiry', async () => {
    const { service, warrantyClaimRepository, workOrderService } =
      createService();
    warrantyClaimRepository.findById.mockResolvedValue({
      _id: claimId,
      status: 'OPEN',
      createdAt: new Date('2000-01-01T00:00:00.000Z'),
      warrantyExpiresAt: new Date('2000-01-02T00:00:00.000Z'),
      vehicleId,
      originalWorkOrderNo: 'WO-1',
      claimNo: 'WC-1',
      description: 'Rework needed',
    });
    workOrderService.createWarrantyWorkOrder.mockResolvedValue({
      _id: '507f1f77bcf86cd799439013',
      workOrderNo: 'WO-2',
    });
    warrantyClaimRepository.approve.mockResolvedValue({
      _id: claimId,
      status: 'APPROVED',
      createdAt: new Date('2000-01-01T00:00:00.000Z'),
      warrantyExpiresAt: new Date('2000-01-02T00:00:00.000Z'),
      followUpWorkOrderNo: 'WO-2',
      followUpWorkOrderId: '507f1f77bcf86cd799439013',
    });

    const claim = await service.approve(claimId, { mileage: 100 }, manager);

    expect(workOrderService.createWarrantyWorkOrder).toHaveBeenCalledTimes(1);
    expect(claim.isWithinWarranty).toBe(false);
  });

  it('creates the warranty work order and approves the claim in one transaction', async () => {
    const { service, warrantyClaimRepository, workOrderService, session } =
      createService();
    warrantyClaimRepository.findById.mockResolvedValue({
      _id: claimId,
      status: 'OPEN',
      warrantyExpiresAt: futureExpiry,
      createdAt: new Date('2098-01-01T00:00:00.000Z'),
      vehicleId,
      originalWorkOrderNo: 'WO-1',
      claimNo: 'WC-1',
      description: 'Rework needed',
    });
    workOrderService.createWarrantyWorkOrder.mockResolvedValue({
      _id: '507f1f77bcf86cd799439013',
      workOrderNo: 'WO-2',
    });
    warrantyClaimRepository.approve.mockResolvedValue({
      _id: claimId,
      status: 'APPROVED',
      createdAt: new Date('2098-01-01T00:00:00.000Z'),
      warrantyExpiresAt: futureExpiry,
      followUpWorkOrderNo: 'WO-2',
      followUpWorkOrderId: '507f1f77bcf86cd799439013',
    });

    const claim = await service.approve(claimId, { mileage: 50000 }, manager);

    expect(session.withTransaction).toHaveBeenCalledTimes(1);
    expect(workOrderService.createWarrantyWorkOrder).toHaveBeenCalledWith(
      expect.objectContaining({ vehicleId, mileage: 50000 }),
      claimId,
      manager,
      session,
    );
    expect(warrantyClaimRepository.approve).toHaveBeenCalledWith(
      claimId,
      'WO-2',
      '507f1f77bcf86cd799439013',
      manager,
      session,
    );
    expect(claim.followUpWorkOrderStatus).toBe('WAITING_ASSIGNMENT');
    expect(session.endSession).toHaveBeenCalled();
  });

  it('does not close an approved claim before its warranty work order is completed', async () => {
    const { service, warrantyClaimRepository, workOrderService } =
      createService();
    warrantyClaimRepository.findById.mockResolvedValue({
      _id: claimId,
      status: 'APPROVED',
      warrantyExpiresAt: futureExpiry,
      followUpWorkOrderId: '507f1f77bcf86cd799439013',
    });
    workOrderService.getWorkOrderById.mockResolvedValue({
      status: 'IN_PROGRESS',
    });

    await expect(service.close(claimId, manager)).rejects.toMatchObject({
      resultCode: '4001',
    });
    expect(warrantyClaimRepository.close).not.toHaveBeenCalled();
  });
});
