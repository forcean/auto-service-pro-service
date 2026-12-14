import * as jwt from 'jsonwebtoken';
import type { Request, Response } from 'express';
import { AuthMiddleware } from 'src/core/middleware/auth.middleware';

describe('AuthMiddleware (F-001)', () => {
  const SECRET = 'middleware-test-secret';
  const POLICY_PERMISSIONS = ['view:quotations', 'approve:quotation'];
  const storedUser = () => ({
    publicId: 'staff-1',
    role: 'SAL',
    activeFlag: true,
    permissions: ['stale:permission'],
  });

  beforeAll(() => {
    process.env.JWT_SECRET = SECRET;
  });

  const getPermissions = jest.fn();

  beforeEach(() => {
    getPermissions.mockReset().mockResolvedValue(POLICY_PERMISSIONS);
  });

  const run = async (token: string, isSessionActive: boolean) => {
    const middleware = new AuthMiddleware(
      { getUserByPublicId: jest.fn().mockResolvedValue(storedUser()) } as never,
      {
        hasActiveAccessToken: jest.fn().mockResolvedValue(isSessionActive),
      } as never,
      { getPermissions } as never,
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
    await expect(run(tokenFor(), true)).resolves.toMatchObject({
      publicId: 'staff-1',
      role: 'SAL',
    });
  });

  it('takes permissions from the role policy, not the stored copy (F-009)', async () => {
    const authUser = await run(tokenFor(), true);

    expect(getPermissions).toHaveBeenCalledWith('SAL');
    expect(authUser?.permissions).toEqual(POLICY_PERMISSIONS);
  });

  it('signs nobody in when the policy cannot be read', async () => {
    getPermissions.mockRejectedValue(new Error('db down'));
    await expect(run(tokenFor(), true)).resolves.toBeUndefined();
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
