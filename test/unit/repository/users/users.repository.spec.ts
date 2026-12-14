import { UsersRepository } from 'src/repository/users/users.repository';
import { UsersSchema } from 'src/repository/users/users.schema';

describe('UsersRepository unique publicId (F-007)', () => {
  const newUser = {
    publicId: 'staff-1',
    painTextPassword: 'x',
    email: 'staff@example.com',
    phoneNumber: '0800000000',
    firstname: 'Staff',
    lastname: 'One',
    role: 'SAL',
  } as never;

  const repositoryWith = (create: jest.Mock) =>
    new UsersRepository({ create } as never);

  it('declares a unique index on publicId', () => {
    expect(UsersSchema.indexes()).toContainEqual([
      { publicId: 1 },
      expect.objectContaining({ unique: true, name: 'uniq_user_public_id' }),
    ]);
  });

  it('reports a concurrent duplicate as 4090', async () => {
    const repository = repositoryWith(
      jest.fn().mockRejectedValue({ code: 11000 }),
    );

    await expect(
      repository.createUser(newUser, 'hash', 'admin-1', []),
    ).rejects.toMatchObject({ resultCode: '4090' });
    await expect(
      repository.createUserSysOwner(newUser, 'hash', []),
    ).rejects.toMatchObject({ resultCode: '4090' });
  });

  it('still reports other insert failures as false', async () => {
    const repository = repositoryWith(
      jest.fn().mockRejectedValue(new Error('db down')),
    );

    await expect(
      repository.createUser(newUser, 'hash', 'admin-1', []),
    ).resolves.toBe(false);
  });
});
