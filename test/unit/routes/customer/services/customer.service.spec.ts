import { CustomerService } from 'src/routes/customer/services/customer.service';

describe('CustomerService intake roles (D7)', () => {
  const build = () => {
    const repository = {
      create: jest.fn().mockResolvedValue({ id: 'c-1' }),
      update: jest.fn().mockResolvedValue({ id: 'c-1' }),
      toResponse: jest.fn((customer: unknown) => customer),
    };
    return { service: new CustomerService(repository as any), repository };
  };

  it('lets sales register and update a customer', async () => {
    const { service, repository } = build();
    const sales = { role: 'SAL' } as any;

    await service.create({} as any, sales);
    await service.update('c-1', {} as any, sales);

    expect(repository.create).toHaveBeenCalled();
    expect(repository.update).toHaveBeenCalled();
  });

  it.each(['ACC', 'STC', 'MEC'])(
    'refuses %s before touching the repository',
    (role) => {
      const { service, repository } = build();
      const user = { role } as any;

      expect(() => service.create({} as any, user)).toThrow(
        expect.objectContaining({ resultCode: '4030' }),
      );
      expect(() => service.update('c-1', {} as any, user)).toThrow(
        expect.objectContaining({ resultCode: '4030' }),
      );
      expect(repository.create).not.toHaveBeenCalled();
      expect(repository.update).not.toHaveBeenCalled();
    },
  );
});
