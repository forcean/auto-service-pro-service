jest.mock('src/repository/users/users.repository', () => ({
  UsersRepository: class UsersRepository {},
}));
jest.mock('src/repository/permissions/policies.repository', () => ({
  PoliciesRepository: class PoliciesRepository {},
}));

import { UserManageService } from 'src/routes/user-management/services/user-manage.service';
import { AuthUser } from 'src/types/user.type';

interface StoredUser {
  _id: string;
  publicId: string;
  role: string;
  activeFlag: boolean;
}

const buildService = (target: StoredUser) => {
  const usersRepository = {
    getUserById: jest.fn().mockResolvedValue(target),
    getUserByPublicId: jest.fn().mockResolvedValue(null),
    resetPassword: jest.fn().mockResolvedValue(true),
    setActiveFlagById: jest.fn().mockResolvedValue(true),
    updateUserByUserId: jest.fn().mockResolvedValue(true),
    createUser: jest.fn().mockResolvedValue(true),
    countActiveSystemOwners: jest.fn().mockResolvedValue(2),
  };
  const policiesRepository = {
    getPermissionsByRole: jest.fn().mockResolvedValue(['view:user']),
  };
  const service = new UserManageService(
    policiesRepository as never,
    usersRepository as never,
  );
  return { service, usersRepository };
};

const actor = (
  role: string,
  publicId = `${role.toLowerCase()}-actor`,
): AuthUser => ({ publicId, role }) as AuthUser;
const user = (
  role: string,
  publicId = `${role.toLowerCase()}-target`,
): StoredUser => ({ _id: `${publicId}-id`, publicId, role, activeFlag: true });

describe('UserManageService target-role rule (D11)', () => {
  beforeAll(() =>
    jest.spyOn(console, 'log').mockImplementation(() => undefined),
  );

  it.each(['SO', 'ADM'])(
    'rejects ADM resetting the password of %s',
    async (targetRole) => {
      const { service, usersRepository } = buildService(user(targetRole));

      await expect(
        service.resetPassword('id', 'NewPass#1', actor('ADM')),
      ).rejects.toMatchObject({ resultCode: '4030' });
      expect(usersRepository.resetPassword).not.toHaveBeenCalled();
    },
  );

  it('lets ADM reset the password of a mechanic', async () => {
    const { service, usersRepository } = buildService(user('MEC'));

    await service.resetPassword('id', 'NewPass#1', actor('ADM'));

    expect(usersRepository.resetPassword).toHaveBeenCalled();
  });

  it('lets SO reset the password of an admin', async () => {
    const { service, usersRepository } = buildService(user('ADM'));

    await service.resetPassword('id', 'NewPass#1', actor('SO'));

    expect(usersRepository.resetPassword).toHaveBeenCalled();
  });

  it('rejects ADM deactivating a system owner', async () => {
    const { service, usersRepository } = buildService(user('SO'));

    await expect(
      service.setUserActiveStatus('id', false, actor('ADM')),
    ).rejects.toMatchObject({ resultCode: '4030' });
    expect(usersRepository.setActiveFlagById).not.toHaveBeenCalled();
  });

  it('rejects ADM promoting a user to ADM', async () => {
    const { service, usersRepository } = buildService(user('SAL'));

    await expect(
      service.updateUserByUserId(
        { role: 'ADM' } as never,
        'adm-actor',
        'id',
        actor('ADM'),
      ),
    ).rejects.toMatchObject({ resultCode: '4030' });
    expect(usersRepository.updateUserByUserId).not.toHaveBeenCalled();
  });

  it('rejects ADM editing another admin', async () => {
    const { service } = buildService(user('ADM'));

    await expect(
      service.updateUserByUserId(
        { firstname: 'X' } as never,
        'adm-actor',
        'id',
        actor('ADM'),
      ),
    ).rejects.toMatchObject({ resultCode: '4030' });
  });

  it('lets ADM edit their own profile details but not their own role', async () => {
    const self = user('ADM', 'adm-actor');
    const { service, usersRepository } = buildService(self);

    await service.updateUserByUserId(
      { firstname: 'X' } as never,
      'adm-actor',
      'id',
      actor('ADM'),
    );
    expect(usersRepository.updateUserByUserId).toHaveBeenCalled();

    await expect(
      service.updateUserByUserId(
        { role: 'MNG' } as never,
        'adm-actor',
        'id',
        actor('ADM'),
      ),
    ).rejects.toMatchObject({ resultCode: '4030' });
  });

  it('rejects ADM creating another admin', async () => {
    const { service, usersRepository } = buildService(user('MEC'));

    await expect(
      service.register(
        { role: 'ADM', publicId: 'new', painTextPassword: 'x' } as never,
        actor('ADM'),
      ),
    ).rejects.toMatchObject({ resultCode: '4030' });
    expect(usersRepository.createUser).not.toHaveBeenCalled();
  });
});
