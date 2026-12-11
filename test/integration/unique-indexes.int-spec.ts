import { Types } from 'mongoose';
import type { AuthUser } from 'src/types/user.type';
import { UsersRepository } from 'src/repository/users/users.repository';
import { CustomersVehicleRepository } from 'src/repository/customers-vehicle/customers-vehicle.repository';
import { isDuplicateKeyError } from 'src/common/utils/mongo-error.util';
import { EUserRole } from 'src/common/dto/roles.enum';
import { EWorkOrderStatus } from 'src/routes/work-order/enums/work-order.enum';
import { settleAll, startTestDatabase, type TestDatabase } from './database';

/** C3 (F-007, F-039) and B6 (F-025): uniqueness the database enforces. */
describe('unique indexes on a real database', () => {
  const admin = { publicId: 'admin-1', role: 'ADM' } as AuthUser;
  let db: TestDatabase;

  beforeAll(async () => {
    db = await startTestDatabase();
  });

  afterEach(() => db.reset());
  afterAll(() => db?.stop());

  describe('users.publicId (F-007)', () => {
    const newUser = (email: string) =>
      ({
        publicId: 'staff-1',
        painTextPassword: 'unused',
        email,
        phoneNumber: '0800000000',
        firstname: 'Staff',
        lastname: 'One',
        role: EUserRole.Sale,
      }) as never;

    it('lets only one of two concurrent registrations with one login id succeed', async () => {
      const users = db.module.get(UsersRepository);

      const { fulfilled, rejected } = await settleAll([
        () => users.createUser(newUser('a@example.com'), 'hash', 'admin-1', []),
        () => users.createUser(newUser('b@example.com'), 'hash', 'admin-1', []),
      ]);

      expect(fulfilled).toEqual([true]);
      expect(rejected).toEqual([
        expect.objectContaining({ resultCode: '4090' }),
      ]);
      await expect(
        db.connection
          .collection('users')
          .countDocuments({ publicId: 'staff-1' }),
      ).resolves.toBe(1);
    });
  });

  describe('active vehicle plate (F-039)', () => {
    const vehicle = (licensePlate: string, province: string) =>
      ({
        firstname: 'Somchai',
        lastname: 'Jaidee',
        phoneNumber: '0812345678',
        licensePlate,
        province,
        status: 'PENDING',
        vin: 'VIN-1',
        mileage: '1000',
        vehicle: { brand: 'Toyota', model: 'Vios' },
      }) as never;

    it('refuses a second active vehicle with the same plate, after normalising', async () => {
      const vehicles = db.module.get(CustomersVehicleRepository);

      const { fulfilled, rejected } = await settleAll([
        () =>
          vehicles.createCustomerVehicle(vehicle('AB-1', 'BANGKOK'), 'sale-1'),
        () =>
          vehicles.createCustomerVehicle(
            vehicle('  AB-1 ', ' bangkok'),
            'sale-1',
          ),
      ]);

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(isDuplicateKeyError(rejected[0])).toBe(true);
    });

    it('lets a deleted plate be registered again (F-038)', async () => {
      const vehicles = db.module.get(CustomersVehicleRepository);
      const first = await vehicles.createCustomerVehicle(
        vehicle('AB-1', 'BANGKOK'),
        'sale-1',
      );
      await vehicles.softDeleteById(String(first._id), admin.publicId);

      await expect(
        vehicles.createCustomerVehicle(vehicle('AB-1', 'BANGKOK'), 'sale-1'),
      ).resolves.toBeDefined();
      await expect(
        vehicles.getVehicleByLicensePlate('AB-1', 'bangkok'),
      ).resolves.not.toBeNull();
    });
  });

  describe('one open work order per vehicle (F-025, D10)', () => {
    const workOrders = () => db.connection.collection('work_orders');
    const workOrder = (
      vehicleId: Types.ObjectId,
      status: EWorkOrderStatus,
    ) => ({
      workOrderNo: `WO-${new Types.ObjectId().toString()}`,
      vehicleId,
      status,
      isDeleted: false,
      mileage: 1000,
    });

    it('refuses a second open work order for the same vehicle', async () => {
      const vehicleId = new Types.ObjectId();
      await workOrders().insertOne(workOrder(vehicleId, EWorkOrderStatus.OPEN));

      const second = workOrders().insertOne(
        workOrder(vehicleId, EWorkOrderStatus.IN_PROGRESS),
      );

      await expect(second).rejects.toMatchObject({ code: 11000 });
    });

    it('allows a new job once the previous one is completed', async () => {
      const vehicleId = new Types.ObjectId();
      await workOrders().insertOne(
        workOrder(vehicleId, EWorkOrderStatus.COMPLETED),
      );

      await expect(
        workOrders().insertOne(workOrder(vehicleId, EWorkOrderStatus.OPEN)),
      ).resolves.toBeDefined();
    });
  });
});
