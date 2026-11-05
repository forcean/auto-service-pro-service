import { WarrantyClaimService } from './warranty-claim.service';

describe('WarrantyClaimService', () => {
  const manager = {
    id: 'user-id',
    publicId: 'manager-1',
    email: 'manager@example.com',
    firstname: 'Manager',
    lastname: 'One',
    role: 'MNG',
    activeFlag: true,
    permissions: [],
  };

  const createService = (overrides: Record<string, unknown> = {}) => {
    const warrantyClaimRepository = {
      findById: jest.fn(),
      create: jest.fn(),
      approve: jest.fn(),
      ...overrides,
    };
    const workOrderService = {
      getWorkOrderByNo: jest.fn(),
      createWorkOrder: jest.fn(),
    };
    const documentNoService = { generate: jest.fn() };

    return {
      service: new WarrantyClaimService(
        warrantyClaimRepository as any,
        workOrderService as any,
        documentNoService as any,
      ),
      warrantyClaimRepository,
      workOrderService,
      documentNoService,
    };
  };

  it('does not create a claim after its warranty has expired', async () => {
    const { service, workOrderService, documentNoService } = createService();
    workOrderService.getWorkOrderByNo.mockResolvedValue({
      checkInDate: '2000-01-01T00:00:00.000Z',
    });

    await expect(service.create({
      workOrderNo: 'WO-1',
      description: 'Rework needed',
      warrantyDays: 30,
    }, manager)).rejects.toMatchObject({ resultCode: '4001' });
    expect(documentNoService.generate).not.toHaveBeenCalled();
  });

  it('does not approve an open claim once its warranty has expired', async () => {
    const { service, warrantyClaimRepository, workOrderService } = createService();
    warrantyClaimRepository.findById.mockResolvedValue({
      _id: '507f1f77bcf86cd799439011',
      status: 'OPEN',
      warrantyExpiresAt: new Date('2000-01-01T00:00:00.000Z'),
    });

    await expect(service.approve('507f1f77bcf86cd799439011', { mileage: 100 }, manager))
      .rejects.toMatchObject({ resultCode: '4001' });
    expect(workOrderService.createWorkOrder).not.toHaveBeenCalled();
  });
});
