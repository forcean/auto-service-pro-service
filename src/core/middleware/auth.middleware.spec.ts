import * as jwt from 'jsonwebtoken';
import type { Request, Response } from 'express';
import { AuthMiddleware } from './auth.middleware';

describe('AuthMiddleware (F-001)', () => {
  const SECRET = 'middleware-test-secret';
  const user = { publicId: 'staff-1', role: 'SAL', activeFlag: true };

  beforeAll(() => {
    process.env.JWT_SECRET = SECRET;
  });

  const run = async (token: string, isSessionActive: boolean) => {
    const middleware = new AuthMiddleware(
      { getUserByPublicId: jest.fn().mockResolvedValue(user) } as never,
      {
        hasActiveAccessToken: jest.fn().mockResolvedValue(isSessionActive),
      } as never,
    );
    const req = { cookies: { accessToken: token } } as unknown as Request;
    const next = jest.fn();
    await middleware.use(req, {} as Response, next);
    expect(next).toHaveBeenCalled();
    return req.authUser;
  };
  const tokenFor = (options: jwt.SignOptions = {}) =>
    jwt.sign({ publicId: 'staff-1' }, SECRET, {
      algorithm: 'HS256',
      expiresIn: 3600,
      ...options,
    });

  it('accepts a signed token of a live session', async () => {
    await expect(run(tokenFor(), true)).resolves.toEqual(user);
  });

  it('rejects a signed token after logout (session revoked)', async () => {
    await expect(run(tokenFor(), false)).resolves.toBeUndefined();
  });

  it('rejects a token signed with another algorithm', async () => {
    await expect(
      run(tokenFor({ algorithm: 'HS512' }), true),
    ).resolves.toBeUndefined();
  });
});
