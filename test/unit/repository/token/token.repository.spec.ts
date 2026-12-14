import { TokenRepository } from 'src/repository/token/token.repository';
import { hashToken } from 'src/common/utils/token-hash.util';

describe('TokenRepository (F-055)', () => {
  const tokens = {
    accessToken: 'raw-access-token',
    accessTokenExpiresDt: new Date('2026-12-09T10:00:00Z'),
    refreshToken: 'raw-refresh-token',
    refreshTokenExpiresDt: new Date('2026-12-16T09:00:00Z'),
  };

  it('stores only token hashes, never the raw tokens', async () => {
    const model = { create: jest.fn().mockResolvedValue({}) };
    const repository = new TokenRepository(model as never);

    await repository.createSession('staff-1', tokens);

    const stored = JSON.stringify(model.create.mock.calls[0][0]);
    expect(stored).not.toContain('raw-access-token');
    expect(stored).not.toContain('raw-refresh-token');
    expect(model.create).toHaveBeenCalledWith(
      expect.objectContaining({
        accessTokenHash: hashToken('raw-access-token'),
        refreshTokenHash: hashToken('raw-refresh-token'),
      }),
    );
  });

  it('rotates only a live session found by the current refresh token hash', async () => {
    const lean = jest.fn().mockResolvedValue(null);
    const model = { findOneAndUpdate: jest.fn().mockReturnValue({ lean }) };
    const repository = new TokenRepository(model as never);

    await repository.rotateSession('old-refresh', tokens);

    const filter = model.findOneAndUpdate.mock.calls[0][0] as {
      refreshTokenHash: string;
      refreshTokenExpiresDt: { $gt: Date };
    };
    expect(filter.refreshTokenHash).toBe(hashToken('old-refresh'));
    expect(filter.refreshTokenExpiresDt.$gt).toBeInstanceOf(Date);
  });

  describe('deleteSessionsByPublicId (F-008)', () => {
    it('ends every session of the user', async () => {
      const model = {
        deleteMany: jest.fn().mockResolvedValue({ deletedCount: 3 }),
      };
      const repository = new TokenRepository(model as never);

      await expect(
        repository.deleteSessionsByPublicId('staff-1'),
      ).resolves.toBe(3);
      expect(model.deleteMany).toHaveBeenCalledWith({
        publicId: { $eq: 'staff-1' },
      });
    });

    it('keeps the session holding the given access token', async () => {
      const model = {
        deleteMany: jest.fn().mockResolvedValue({ deletedCount: 2 }),
      };
      const repository = new TokenRepository(model as never);

      await repository.deleteSessionsByPublicId('staff-1', 'raw-access-token');

      expect(model.deleteMany).toHaveBeenCalledWith({
        publicId: { $eq: 'staff-1' },
        accessTokenHash: { $ne: hashToken('raw-access-token') },
      });
    });
  });
});
