jest.mock('src/repository/users/users.repository', () => ({
  UsersRepository: class UsersRepository {},
}));
jest.mock('src/repository/token/token.repository', () => ({
  TokenRepository: class TokenRepository {},
}));

import { ConfigService } from '@nestjs/config';
import { AuthService } from './auth.service';
import { BusinessException } from 'src/common/exceptions/business.exception';

const PASSWORD = 'Correct#Pass1';
/** bcrypt hash of PASSWORD (cost 4, test only). */
const PASSWORD_HASH =
  '$2b$04$MOuh6VeEKeY//sIcIwsRMe6toarBNQNsibq5nhd9txFuv/PDc77Wu';

const buildService = (user: Record<string, unknown> | null) => {
  const usersRepository = {
    getUserByPublicId: jest.fn().mockResolvedValue(user),
    updateLastLogin: jest.fn().mockResolvedValue(true),
  };
  const tokenRepository = { insertToken: jest.fn().mockResolvedValue(true) };
  const config = {
    get: jest.fn((key: string) => `${key}-test-value`),
  } as unknown as ConfigService;
  const service = new AuthService(
    config,
    usersRepository as never,
    tokenRepository as never,
  );
  return { service, tokenRepository };
};

const storedUser = (activeFlag: boolean) => ({
  publicId: 'staff-1',
  role: 'SAL',
  activeFlag,
  credentialId: PASSWORD_HASH,
});

const loginError = async (
  user: Record<string, unknown> | null,
  password: string,
) => {
  const { service } = buildService(user);
  return service
    .loginByPublicId({ publicId: 'staff-1', painTextPassword: password })
    .then(
      () => undefined,
      (error: unknown) => error,
    );
};

describe('AuthService login (F-004)', () => {
  beforeAll(() =>
    jest.spyOn(console, 'log').mockImplementation(() => undefined),
  );

  it('gives the same 401 answer for unknown user, wrong password and inactive account', async () => {
    const errors = [
      await loginError(null, PASSWORD),
      await loginError(storedUser(true), 'Wrong#Pass1'),
      await loginError(storedUser(false), PASSWORD),
    ];

    for (const error of errors) {
      expect(error).toBeInstanceOf(BusinessException);
      const exception = error as BusinessException;
      expect(exception.getStatus()).toBe(401);
      expect(exception.getResponse()).toEqual(
        (errors[0] as BusinessException).getResponse(),
      );
    }
  });

  it('issues tokens to an active user with the right password', async () => {
    const { service, tokenRepository } = buildService(storedUser(true));

    const result = await service.loginByPublicId({
      publicId: 'staff-1',
      painTextPassword: PASSWORD,
    });

    expect(result.accessToken).toEqual(expect.any(String));
    expect(tokenRepository.insertToken).toHaveBeenCalled();
  });
});
