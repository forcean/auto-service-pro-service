jest.mock('src/repository/users/users.repository', () => ({
  UsersRepository: class UsersRepository {},
}));
jest.mock('src/repository/permissions/policies.repository', () => ({
  PoliciesRepository: class PoliciesRepository {},
}));
jest.mock('src/repository/token/token.repository', () => ({
  TokenRepository: class TokenRepository {},
}));

import { UserManageService } from 'src/routes/user-management/services/user-manage.service';
import { AuthUser } from 'src/types/user.type';
import * as bcrypt from 'bcrypt';

interface StoredUser {
  _id: string;
  publicId: string;
  role: string;
  activeFlag: boolean;
  managerId?: string;
  credentialId?: string;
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
    findManagerLinksByRoles: jest.fn().mockResolvedValue(new Map()),
  };
  const policiesRepository = {
    getPermissionsByRole: jest.fn().mockResolvedValue(['view:user']),
  };
  const tokenRepository = {
    deleteSessionsByPublicId: jest.fn().mockResolvedValue(1),
  };
  const service = new UserManageService(
    policiesRepository as never,
    usersRepository as never,
    tokenRepository as never,
  );
  return { service, usersRepository, tokenRepository };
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

describe('UserManageService sessions on password change (F-008)', () => {
  it('ends every session of the user after an admin reset', async () => {
    const { service, tokenRepository } = buildService(user('MEC'));

    await service.resetPassword('id', 'NewPass1', actor('ADM'));

    expect(tokenRepository.deleteSessionsByPublicId).toHaveBeenCalledWith(
      'mec-target',
    );
  });

  describe('changeOwnPassword', () => {
    const credentialId = bcrypt.hashSync('OldPass1', 4);
    const self = (): StoredUser => ({
      ...user('SAL', 'sal-actor'),
      credentialId,
    });

    it('stores the new hash and keeps only the current session', async () => {
      const { service, usersRepository, tokenRepository } =
        buildService(self());
      usersRepository.getUserByPublicId.mockResolvedValue(self());

      await service.changeOwnPassword(
        actor('SAL'),
        { currentPassword: 'OldPass1', newPassword: 'NewPass1' },
        'current-access-token',
      );

      const [storedHash, updatedBy, id] =
        usersRepository.resetPassword.mock.calls[0];
      expect(bcrypt.compareSync('NewPass1', storedHash)).toBe(true);
      expect(updatedBy).toBe('sal-actor');
      expect(id).toBe('sal-actor-id');
      expect(tokenRepository.deleteSessionsByPublicId).toHaveBeenCalledWith(
        'sal-actor',
        'current-access-token',
      );
    });

    it('rejects a wrong current password', async () => {
      const { service, usersRepository, tokenRepository } =
        buildService(self());
      usersRepository.getUserByPublicId.mockResolvedValue(self());

      await expect(
        service.changeOwnPassword(
          actor('SAL'),
          { currentPassword: 'Wrong1', newPassword: 'NewPass1' },
          'token',
        ),
      ).rejects.toMatchObject({ resultCode: '4001' });
      expect(usersRepository.resetPassword).not.toHaveBeenCalled();
      expect(tokenRepository.deleteSessionsByPublicId).not.toHaveBeenCalled();
    });

    it('rejects a new password equal to the current one', async () => {
      const { service, usersRepository } = buildService(self());
      usersRepository.getUserByPublicId.mockResolvedValue(self());

      await expect(
        service.changeOwnPassword(
          actor('SAL'),
          { currentPassword: 'OldPass1', newPassword: 'OldPass1' },
          'token',
        ),
      ).rejects.toMatchObject({ resultCode: '4001' });
      expect(usersRepository.resetPassword).not.toHaveBeenCalled();
    });
  });
});

describe('UserManageService manager validation (F-006)', () => {
  const MANAGER_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const newUser = (managerId: string) =>
    ({
      role: 'MEC',
      publicId: 'new',
      painTextPassword: 'NewPass1',
      managerId,
    }) as never;

  it.each([
    ['does not exist', null],
    ['is inactive', { ...user('MNG'), activeFlag: false }],
    ['is a mechanic', user('MEC')],
  ])('rejects a manager who %s', async (_case, manager) => {
    const { service, usersRepository } = buildService(user('MEC'));
    usersRepository.getUserById.mockResolvedValue(manager);

    await expect(
      service.register(newUser(MANAGER_ID), actor('ADM')),
    ).rejects.toMatchObject({ resultCode: '4001' });
    expect(usersRepository.createUser).not.toHaveBeenCalled();
  });

  it('creates a user under an active manager', async () => {
    const { service, usersRepository } = buildService(user('MNG'));

    await service.register(newUser(MANAGER_ID), actor('ADM'));

    expect(usersRepository.createUser).toHaveBeenCalled();
  });

  it('rejects a user as their own manager', async () => {
    const { service, usersRepository } = buildService(user('MEC'));

    await expect(
      service.updateUserByUserId(
        { managerId: 'mec-target-id' } as never,
        'adm-actor',
        'mec-target-id',
        actor('ADM'),
      ),
    ).rejects.toMatchObject({ resultCode: '4001' });
    expect(usersRepository.updateUserByUserId).not.toHaveBeenCalled();
  });

  it('rejects a manager line that leads back to the user', async () => {
    // B (target) would report to A, but A already reports to B.
    const target = user('MNG', 'b');
    const { service, usersRepository } = buildService(target);
    usersRepository.getUserById.mockImplementation((id: string) =>
      Promise.resolve(id === 'a-id' ? user('MNG', 'a') : target),
    );
    usersRepository.findManagerLinksByRoles.mockResolvedValue(
      new Map([
        ['a-id', 'b-id'],
        ['b-id', undefined],
      ]),
    );

    await expect(
      service.updateUserByUserId(
        { managerId: 'a-id' } as never,
        'adm-actor',
        'b-id',
        actor('ADM'),
      ),
    ).rejects.toMatchObject({ resultCode: '4001' });
    expect(usersRepository.updateUserByUserId).not.toHaveBeenCalled();
  });

  it('does not load the manager graph for a user who cannot manage anyone', async () => {
    const { service, usersRepository } = buildService(user('MEC'));
    usersRepository.getUserById.mockImplementation((id: string) =>
      Promise.resolve(id === MANAGER_ID ? user('MNG') : user('MEC')),
    );

    await service.updateUserByUserId(
      { managerId: MANAGER_ID } as never,
      'adm-actor',
      'mec-target-id',
      actor('ADM'),
    );

    expect(usersRepository.findManagerLinksByRoles).not.toHaveBeenCalled();
    expect(usersRepository.updateUserByUserId).toHaveBeenCalled();
  });
});
