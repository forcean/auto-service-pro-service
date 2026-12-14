import { Injectable, Inject, HttpStatus, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { LoginDto } from '../dtos/auth.dto';
import { UsersRepository } from 'src/repository/users/users.repository';
import * as bcrypt from 'bcrypt';
import * as jwt from 'jsonwebtoken';
import { refreshTokenDto } from '../dtos/token.dto';
import { TokenRepository } from 'src/repository/token/token.repository';
import { BusinessException } from 'src/common/exceptions/business.exception';
import {
  IAuthTokenResponse,
  ISessionTokens,
} from '../interface/token.interface';
import {
  TOKEN_EXPIRE,
  TOKEN_REFRESH_EXPIRE,
  TOKEN_REFRESH_SECRET,
  TOKEN_SECRET,
  JWT_ALGORITHM,
  DUMMY_PASSWORD_HASH,
  INVALID_CREDENTIALS_CODE,
  INVALID_CREDENTIALS_MESSAGE,
  INVALID_SESSION_CODE,
  INVALID_SESSION_MESSAGE,
} from '../constants/auth.constant';

interface IJwtSecrets {
  accessSecret: string;
  refreshSecret: string;
}

interface IRefreshTokenPayload {
  publicId: string;
  exp: number;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private configService: ConfigService,
    @Inject(UsersRepository) private readonly usersRepository: UsersRepository,
    @Inject(TokenRepository) private readonly tokenRepository: TokenRepository,
  ) {}

  async loginByPublicId(loginDto: LoginDto): Promise<IAuthTokenResponse> {
    const secrets = this.getSecrets();
    const getUser = await this.usersRepository.getUserByPublicId(
      loginDto.publicId,
    );

    // Always run bcrypt, even for unknown users, so response time does not
    // reveal whether an account exists.
    const isPasswordValid = await bcrypt.compare(
      loginDto.painTextPassword,
      getUser?.credentialId ?? DUMMY_PASSWORD_HASH,
    );
    if (!getUser || !isPasswordValid || !getUser.activeFlag) {
      throw new BusinessException(
        INVALID_CREDENTIALS_CODE,
        INVALID_CREDENTIALS_MESSAGE,
        HttpStatus.UNAUTHORIZED,
      );
    }

    const refreshTokenExpiresDt = new Date(
      Date.now() + TOKEN_REFRESH_EXPIRE * 1000,
    );
    const tokens = this.signTokens(
      { publicId: getUser.publicId, role: getUser.role },
      refreshTokenExpiresDt,
      secrets,
    );

    const insertLastLogin = await this.usersRepository.updateLastLogin(
      getUser.publicId,
    );
    if (!insertLastLogin) {
      throw new BusinessException('4011', 'Failed to update last login');
    }

    const isSessionCreated = await this.tokenRepository.createSession(
      getUser.publicId,
      tokens,
    );
    if (!isSessionCreated) {
      throw new BusinessException('4011', 'Failed to insert token');
    }

    return this.toTokenResponse(tokens);
  }

  /**
   * Issues a new access token and rotates the refresh token. Works after
   * the access token has expired. The session still ends at the time set at
   * login: rotation does not extend it.
   */
  async createNewAccessToken(
    refreshTokenDto: refreshTokenDto,
    cookieRefreshToken?: string,
  ): Promise<IAuthTokenResponse> {
    const secrets = this.getSecrets();
    const currentRefreshToken =
      refreshTokenDto.refreshToken ?? cookieRefreshToken;
    if (!currentRefreshToken) throw this.invalidSession();

    const payload = this.verifyRefreshToken(
      currentRefreshToken,
      secrets.refreshSecret,
    );
    const user = await this.usersRepository.getUserByPublicId(payload.publicId);
    if (!user?.activeFlag) throw this.invalidSession();

    const tokens = this.signTokens(
      { publicId: user.publicId, role: user.role },
      new Date(payload.exp * 1000),
      secrets,
    );
    const session = await this.tokenRepository.rotateSession(
      currentRefreshToken,
      tokens,
    );
    // Unknown, already used, revoked or expired refresh token.
    if (!session) throw this.invalidSession();

    return this.toTokenResponse({
      ...tokens,
      refreshTokenExpiresDt: session.refreshTokenExpiresDt,
    });
  }

  async revokeSession(tokens: {
    accessToken?: string;
    refreshToken?: string;
  }): Promise<void> {
    await this.tokenRepository.deleteSession(tokens);
  }

  private getSecrets(): IJwtSecrets {
    const accessSecret = this.configService.get<string>(TOKEN_SECRET);
    const refreshSecret = this.configService.get<string>(TOKEN_REFRESH_SECRET);
    if (!accessSecret || !refreshSecret) {
      throw new BusinessException('4012', 'JWT secrets are not defined');
    }
    return { accessSecret, refreshSecret };
  }

  /** Each token gets a random jti so every issued token is unique. */
  private signTokens(
    claims: { publicId: string; role: string },
    refreshTokenExpiresDt: Date,
    secrets: IJwtSecrets,
  ): ISessionTokens {
    const accessToken = jwt.sign(claims, secrets.accessSecret, {
      algorithm: JWT_ALGORITHM,
      expiresIn: TOKEN_EXPIRE,
      jwtid: randomUUID(),
    });
    const refreshLifetimeSeconds = Math.max(
      1,
      Math.floor((refreshTokenExpiresDt.getTime() - Date.now()) / 1000),
    );
    const refreshToken = jwt.sign(
      { publicId: claims.publicId },
      secrets.refreshSecret,
      {
        algorithm: JWT_ALGORITHM,
        expiresIn: refreshLifetimeSeconds,
        jwtid: randomUUID(),
      },
    );
    return {
      accessToken,
      accessTokenExpiresDt: new Date(Date.now() + TOKEN_EXPIRE * 1000),
      refreshToken,
      refreshTokenExpiresDt,
    };
  }

  private verifyRefreshToken(
    refreshToken: string,
    refreshSecret: string,
  ): IRefreshTokenPayload {
    try {
      const payload = jwt.verify(refreshToken, refreshSecret, {
        algorithms: [JWT_ALGORITHM],
      });
      if (
        typeof payload === 'string' ||
        typeof payload.publicId !== 'string' ||
        typeof payload.exp !== 'number'
      ) {
        throw this.invalidSession();
      }
      return { publicId: payload.publicId, exp: payload.exp };
    } catch (error: unknown) {
      if (error instanceof BusinessException) throw error;
      this.logger.warn(
        `Refresh token rejected: ${error instanceof Error ? error.name : 'unknown'}`,
      );
      throw this.invalidSession();
    }
  }

  private invalidSession(): BusinessException {
    return new BusinessException(
      INVALID_SESSION_CODE,
      INVALID_SESSION_MESSAGE,
      HttpStatus.UNAUTHORIZED,
    );
  }

  private toTokenResponse(tokens: ISessionTokens): IAuthTokenResponse {
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      accessTokenExpiresDt: tokens.accessTokenExpiresDt.toISOString(),
      refreshTokenExpiresDt: tokens.refreshTokenExpiresDt.toISOString(),
    };
  }
}
