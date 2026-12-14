import { CustomerCrmService } from 'src/routes/customer-crm/services/customer-crm.service';

describe('CustomerCrmService (D8, F-054)', () => {
  const build = () => {
    const repository = {
      findCustomers: jest.fn().mockResolvedValue({ data: [] }),
      findCustomerDetail: jest.fn().mockResolvedValue({ customer: {} }),
    };
    return { service: new CustomerCrmService(repository as any), repository };
  };

  it('refuses a phone number as the customer key (400)', async () => {
    const { service, repository } = build();

    await expect(
      service.findCustomerDetail('0812345678'),
    ).rejects.toMatchObject({ resultCode: '4001' });
    expect(repository.findCustomerDetail).not.toHaveBeenCalled();
  });

  it('looks a customer up by id', async () => {
    const { service, repository } = build();

    await service.findCustomerDetail('507f1f77bcf86cd799439011');

    expect(repository.findCustomerDetail).toHaveBeenCalledWith(
      '507f1f77bcf86cd799439011',
    );
  });

  it.each([
    ['SAL', true],
    ['ACC', false],
  ])('passes phone search permission for %s', (role, allowed) => {
    const { service, repository } = build();

    void service.findCustomers({ page: 1, limit: 20, search: '0812' }, role);

    expect(repository.findCustomers).toHaveBeenCalledWith(
      expect.objectContaining({ allowPhoneSearch: allowed }),
    );
  });
});
