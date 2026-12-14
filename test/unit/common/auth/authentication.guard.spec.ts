import { ExecutionContext, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthenticationGuard } from 'src/common/auth/authentication.guard';
import { IS_PUBLIC_KEY } from 'src/common/auth/public.decorator';

function contextFor(
  authUser: unknown,
  isPublic: boolean | undefined,
): { context: ExecutionContext; reflector: Reflector } {
  const handler = () => undefined;
  class TestController {}
  if (isPublic !== undefined) {
    Reflect.defineMetadata(IS_PUBLIC_KEY, isPublic, handler);
  }
  const context = {
    getHandler: () => handler,
    getClass: () => TestController,
    switchToHttp: () => ({ getRequest: () => ({ authUser }) }),
  } as unknown as ExecutionContext;
  return { context, reflector: new Reflector() };
}

describe('AuthenticationGuard (F-010)', () => {
  it('refuses a route without @Public() when nobody is signed in', () => {
    const { context, reflector } = contextFor(undefined, undefined);
    const guard = new AuthenticationGuard(reflector);

    expect(() => guard.canActivate(context)).toThrow(
      expect.objectContaining({
        resultCode: '4013',
        status: HttpStatus.UNAUTHORIZED,
      }) as Error,
    );
  });

  it('lets a signed-in user through', () => {
    const { context, reflector } = contextFor({ role: 'MEC' }, undefined);
    expect(new AuthenticationGuard(reflector).canActivate(context)).toBe(true);
  });

  it('lets anyone reach a @Public() route', () => {
    const { context, reflector } = contextFor(undefined, true);
    expect(new AuthenticationGuard(reflector).canActivate(context)).toBe(true);
  });
});
