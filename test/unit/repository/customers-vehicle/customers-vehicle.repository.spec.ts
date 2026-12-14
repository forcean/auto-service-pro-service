import {
  CustomersVehicleRepository,
  normalizePlateKey,
} from 'src/repository/customers-vehicle/customers-vehicle.repository';
import { CustomersVehicleSchema } from 'src/repository/customers-vehicle/customers-vehicle.schema';

describe('vehicle plate uniqueness (F-039)', () => {
  it('declares a unique index on active vehicles only', () => {
    expect(CustomersVehicleSchema.indexes()).toContainEqual([
      { licensePlate: 1, province: 1 },
      expect.objectContaining({
        name: 'uniq_active_vehicle_plate',
        unique: true,
        partialFilterExpression: { isDeleted: false },
      }),
    ]);
  });

  it('trims the plate and upper-cases the province', () => {
    expect(normalizePlateKey('  กข 1234 ', ' bangkok ')).toEqual({
      licensePlate: 'กข 1234',
      province: 'BANGKOK',
    });
  });

  it('looks a vehicle up by the normalised key', async () => {
    const findOne = jest.fn().mockResolvedValue(null);
    const repository = new CustomersVehicleRepository({ findOne } as never);

    await repository.getVehicleByLicensePlate(' AB-1 ', 'bangkok');

    expect(findOne).toHaveBeenCalledWith({
      licensePlate: 'AB-1',
      province: 'BANGKOK',
      isDeleted: { $ne: true },
    });
  });
});
