import { Types } from 'mongoose';
import { applyOwnerSnapshot } from 'src/repository/work-order/work-order.repository';

describe('applyOwnerSnapshot (F-040)', () => {
  const oldOwnerId = new Types.ObjectId();
  const newOwnerId = new Types.ObjectId();
  const snapshot = {
    customerId: oldOwnerId,
    firstname: 'Old',
    lastname: 'Owner',
    phoneNumber: '0811111111',
  };
  const vehicle = (customerId: Types.ObjectId) => ({
    licensePlate: 'AB-1',
    customerId,
    firstname: 'Current',
    lastname: 'Name',
    phoneNumber: '0822222222',
  });

  it('shows the owner the job was opened for after the vehicle changed hands', () => {
    const result = applyOwnerSnapshot({
      ownerSnapshot: snapshot,
      vehicleId: vehicle(newOwnerId),
    });

    expect(result.vehicleId).toMatchObject({
      licensePlate: 'AB-1',
      customerId: oldOwnerId,
      firstname: 'Old',
      phoneNumber: '0811111111',
    });
  });

  it('keeps live details while the owner is unchanged', () => {
    const workOrder = {
      ownerSnapshot: snapshot,
      vehicleId: vehicle(oldOwnerId),
    };
    expect(applyOwnerSnapshot(workOrder)).toBe(workOrder);
  });

  it('leaves legacy work orders without a snapshot alone', () => {
    const workOrder = { vehicleId: vehicle(newOwnerId) };
    expect(applyOwnerSnapshot(workOrder)).toBe(workOrder);
  });

  it('leaves an unpopulated vehicle reference alone', () => {
    const workOrder = { ownerSnapshot: snapshot, vehicleId: newOwnerId };
    expect(applyOwnerSnapshot(workOrder)).toBe(workOrder);
  });
});
