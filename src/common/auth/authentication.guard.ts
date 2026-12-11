import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { IS_PUBLIC_KEY } from './public.decorator';

/**
 * Default-deny (F-010): a route without @Public() needs the user that
 * AuthMiddleware resolved from a live session. Registered before
 * PermissionsGuard, so permission checks always see a user.
 */
@Injectable()
export class AuthenticationGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request>();
    if (!request.authUser) {
      // resultCode 4013 matches the handler checks the front end already knows.
      throw new BusinessException(
        '4013',
        'Authentication required',
        HttpStatus.UNAUTHORIZED,
      );
    }
    return true;
  }
}
