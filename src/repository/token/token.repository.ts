import { Injectable } from '@nestjs/common';
import { Model } from 'mongoose';
import { InjectModel } from '@nestjs/mongoose';
import { TokenEntity } from './token.schema';
import {
  ISessionTokens,
  ITokenRecord,
} from 'src/routes/auth/interface/token.interface';
import { hashToken } from 'src/common/utils/token-hash.util';

@Injectable()
export class TokenRepository {
  constructor(
    @InjectModel(TokenEntity.name, 'autoservice')
    private readonly tokenEntity: Model<TokenEntity>,
  ) {}

  async createSession(
    publicId: string,
    tokens: ISessionTokens,
  ): Promise<boolean> {
    const created = await this.tokenEntity.create({
      publicId,
      ...this.toHashedTokens(tokens),
      refreshTokenExpiresDt: tokens.refreshTokenExpiresDt,
      loginDt: new Date(),
      refreshFlag: true,
    });
    return Boolean(created);
  }

  /** True when the access token belongs to a live (not revoked) session. */
  async hasActiveAccessToken(accessToken: string): Promise<boolean> {
    const session = await this.tokenEntity.exists({
      accessTokenHash: hashToken(accessToken),
      accessTokenExpiresDt: { $gt: new Date() },
    });
    return session !== null;
  }

  /**
   * Swaps a session's tokens in one atomic update. Returns null when the
   * refresh token is unknown, already rotated or past the session end, so
   * a refresh token can be used only once.
   */
  async rotateSession(
    currentRefreshToken: string,
    next: Omit<ISessionTokens, 'refreshTokenExpiresDt'>,
  ): Promise<ITokenRecord | null> {
    return this.tokenEntity
      .findOneAndUpdate(
        {
          refreshTokenHash: hashToken(currentRefreshToken),
          refreshTokenExpiresDt: { $gt: new Date() },
        },
        { $set: this.toHashedTokens(next) },
        { new: true },
      )
      .lean<ITokenRecord>();
  }

  async deleteSession(tokens: {
    accessToken?: string;
    refreshToken?: string;
  }): Promise<void> {
    const matchers = [
      ...(tokens.accessToken
        ? [{ accessTokenHash: hashToken(tokens.accessToken) }]
        : []),
      ...(tokens.refreshToken
        ? [{ refreshTokenHash: hashToken(tokens.refreshToken) }]
        : []),
    ];
    if (!matchers.length) return;
    await this.tokenEntity.deleteOne({ $or: matchers });
  }

  /**
   * Ends every session of the user, except the one holding keepAccessToken
   * when given. Used after a password change or reset (F-008).
   */
  async deleteSessionsByPublicId(
    publicId: string,
    keepAccessToken?: string,
  ): Promise<number> {
    const result = await this.tokenEntity.deleteMany({
      publicId: { $eq: publicId },
      ...(keepAccessToken
        ? { accessTokenHash: { $ne: hashToken(keepAccessToken) } }
        : {}),
    });
    return result.deletedCount;
  }

  private toHashedTokens(
    tokens: Omit<ISessionTokens, 'refreshTokenExpiresDt'>,
  ) {
    return {
      accessTokenHash: hashToken(tokens.accessToken),
      accessTokenExpiresDt: tokens.accessTokenExpiresDt,
      refreshTokenHash: hashToken(tokens.refreshToken),
    };
  }
}
