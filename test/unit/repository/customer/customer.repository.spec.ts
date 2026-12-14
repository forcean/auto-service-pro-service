import { CustomerRepository } from 'src/repository/customer/customer.repository';
import { EUserRole } from 'src/common/dto/roles.enum';

describe('CustomerRepository', () => {
  const user = {
    id: '1',
    publicId: 'u-1',
    email: 'u@example.com',
    firstname: 'User',
    lastname: 'One',
    role: EUserRole.Admin,
    activeFlag: true,
    permissions: [],
  };

  it('refuses a new spelling for an existing phone until the profile is selected', async () => {
    const customerModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          _id: '507f1f77bcf86cd799439011',
          firstname: 'สมชาย',
          lastname: 'ใจดี',
          phoneNumber: '0812345678',
          phoneNumberNormalized: '0812345678',
        }),
      }),
    };
    const repository = new CustomerRepository(customerModel as any, {} as any);

    await expect(
      repository.resolveForVehicle(
        {
          firstname: 'สมชาย',
          lastname: 'ใจดีมาก',
          phoneNumber: '0812345678',
        },
        user,
      ),
    ).rejects.toMatchObject({ resultCode: '4090' });
  });
});

describe('CustomerRepository phone search (D8)', () => {
  const repository = new CustomerRepository({} as any, {} as any) as any;
  const fields = (filter: { $or: Array<Record<string, unknown>> }) =>
    filter.$or.flatMap((condition) => Object.keys(condition));

  it('searches phone numbers for customer-facing roles', () => {
    expect(fields(repository.buildSearchFilter('0812', true))).toEqual(
      expect.arrayContaining(['phoneNumber', 'phoneNumberNormalized']),
    );
  });

  it('searches names only when phone search is not allowed', () => {
    const searched = fields(repository.buildSearchFilter('0812', false));

    expect(searched).toEqual(['firstname', 'lastname', 'billingName']);
  });
});
