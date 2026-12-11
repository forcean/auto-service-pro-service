import { Injectable, Inject, NestMiddleware, Logger } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { verify } from 'jsonwebtoken';
import { AuthUser } from '../../types/user.type';
import { UsersRepository } from 'src/repository/users/users.repository';
import { TokenRepository } from 'src/repository/token/token.repository';
import { readCookie } from 'src/common/utils/cookie.util';
import { JWT_ALGORITHM } from 'src/routes/auth/constants/auth.constant';
import { RolePermissionsService } from 'src/common/permission/role-permissions.service';

@Injectable()
export class AuthMiddleware implements NestMiddleware {
  private readonly logger = new Logger(AuthMiddleware.name);

  constructor(
    @Inject(UsersRepository) private readonly usersRepository: UsersRepository,
    @Inject(TokenRepository) private readonly tokenRepository: TokenRepository,
    @Inject(RolePermissionsService)
    private readonly rolePermissionsService: RolePermissionsService,
  ) {}

  async use(req: Request, _res: Response, next: NextFunction) {
    const token = readCookie(req, 'accessToken');
    if (token) {
      try {
        req.authUser = await this.resolveUser(token);
      } catch {
        this.logger.warn('Invalid access token');
      }
    }
    next();
  }

  /**
   * A valid signature is not enough: the token must also belong to a live
   * session, so logout takes effect immediately. Permissions come from the
   * role's current policy, not the copy stored on the user (F-009).
   */
  private async resolveUser(token: string): Promise<AuthUser | undefined> {
    const decoded = verify(token, process.env.JWT_SECRET!, {
      algorithms: [JWT_ALGORITHM],
    });
    if (typeof decoded === 'string' || typeof decoded.publicId !== 'string') {
      return undefined;
    }

    const [isSessionActive, user] = await Promise.all([
      this.tokenRepository.hasActiveAccessToken(token),
      this.usersRepository.getUserByPublicId(decoded.publicId),
    ]);
    if (!isSessionActive || !user?.activeFlag) return undefined;

    const permissions = await this.rolePermissionsService.getPermissions(
      user.role,
    );
    user.permissions = [...permissions];
    return user as AuthUser;
  }
}
