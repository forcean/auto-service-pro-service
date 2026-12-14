jest.mock('src/repository/users/users.repository', () => ({
  UsersRepository: class UsersRepository {},
}));
jest.mock('src/repository/token/token.repository', () => ({
  TokenRepository: class TokenRepository {},
}));

import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';
import { AuthService } from 'src/routes/auth/services/auth.service';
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
  const tokenRepository = {
    createSession: jest.fn().mockResolvedValue(true),
    rotateSession: jest.fn(),
  };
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
    expect(tokenRepository.createSession).toHaveBeenCalledWith(
      'staff-1',
      expect.objectContaining({ accessToken: result.accessToken }),
    );
  });
});

describe('AuthService refresh (F-002)', () => {
  const REFRESH_SECRET = 'JWT_REFRESH_SECRET-test-value';
  const ACCESS_SECRET = 'JWT_SECRET-test-value';
  const nowSeconds = () => Math.floor(Date.now() / 1000);
  const refreshTokenFor = (exp: number, secret = REFRESH_SECRET) =>
    jwt.sign({ publicId: 'staff-1', exp }, secret, { algorithm: 'HS256' });
  const sessionEnd = nowSeconds() + 3 * 24 * 3600;

  const refreshWith = (refreshToken: string, rotated: unknown) => {
    const { service, tokenRepository } = buildService(storedUser(true));
    tokenRepository.rotateSession.mockResolvedValue(rotated);
    return {
      tokenRepository,
      result: service.createNewAccessToken({}, refreshToken),
    };
  };
  const rotatedSession = {
    refreshTokenExpiresDt: new Date(sessionEnd * 1000),
  };

  it('works from the refresh cookie alone, without the expired access token', async () => {
    const currentRefreshToken = refreshTokenFor(sessionEnd);
    const { result, tokenRepository } = refreshWith(
      currentRefreshToken,
      rotatedSession,
    );

    const tokens = await result;

    expect(tokens.refreshToken).not.toBe(currentRefreshToken);
    expect(tokenRepository.rotateSession).toHaveBeenCalledWith(
      currentRefreshToken,
      expect.objectContaining({ refreshToken: tokens.refreshToken }),
    );
  });

  it('keeps the session end time set at login', async () => {
    const { result } = refreshWith(refreshTokenFor(sessionEnd), rotatedSession);

    const tokens = await result;
    const rotated = jwt.decode(tokens.refreshToken) as jwt.JwtPayload;

    expect(Math.abs((rotated.exp ?? 0) - sessionEnd)).toBeLessThanOrEqual(1);
  });

  it.each([
    ['an expired refresh token', refreshTokenFor(nowSeconds() - 10)],
    [
      'a token signed with the access secret',
      refreshTokenFor(sessionEnd, ACCESS_SECRET),
    ],
    ['a malformed token', 'not-a-jwt'],
  ])('rejects %s with 401', async (_label, token) => {
    const { result, tokenRepository } = refreshWith(token, rotatedSession);

    await expect(result).rejects.toMatchObject({ resultCode: '4014' });
    expect(tokenRepository.rotateSession).not.toHaveBeenCalled();
  });

  it('rejects a refresh token that was already used or revoked', async () => {
    const { result } = refreshWith(refreshTokenFor(sessionEnd), null);

    await expect(result).rejects.toMatchObject({ resultCode: '4014' });
  });
});
