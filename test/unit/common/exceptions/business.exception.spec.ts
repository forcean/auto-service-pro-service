import { ArgumentsHost, HttpStatus, Logger } from '@nestjs/common';
import {
  BusinessException,
  defaultStatusForResultCode,
} from 'src/common/exceptions/business.exception';
import { HttpExceptionFilter } from 'src/common/exceptions/http-exception.filter';

describe('BusinessException status (F-011)', () => {
  it.each([
    ['4013', HttpStatus.UNAUTHORIZED],
    ['4030', HttpStatus.FORBIDDEN],
    ['4040', HttpStatus.NOT_FOUND],
    ['4041', HttpStatus.NOT_FOUND],
    ['4042', HttpStatus.NOT_FOUND],
    ['4090', HttpStatus.CONFLICT],
    ['4091', HttpStatus.CONFLICT],
  ])('maps %s to %i', (code, status) => {
    expect(new BusinessException(code, 'message').getStatus()).toBe(status);
  });

  it.each(['4000', '4001', '4002', '4003', '4007', '4011', '4012', '5001'])(
    'keeps %s at 400',
    (code) => {
      // 4011 and 4012 also mean "failed to write"; a 401 would log users out.
      expect(defaultStatusForResultCode(code)).toBe(HttpStatus.BAD_REQUEST);
    },
  );

  it('lets an explicit status win', () => {
    const exception = new BusinessException(
      '4012',
      'No token provided',
      HttpStatus.UNAUTHORIZED,
    );

    expect(exception.getStatus()).toBe(HttpStatus.UNAUTHORIZED);
  });
});

describe('HttpExceptionFilter with business codes', () => {
  function respond(exception: unknown) {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          baseUrl: '/api',
          route: { path: '/accounting/journals' },
          authUser: { publicId: 'emp-1', role: 'STC' },
        }),
        getResponse: () => ({ status }),
      }),
    } as unknown as ArgumentsHost;
    new HttpExceptionFilter().catch(exception, host);
    return { status, json };
  }

  it('answers a role denial with 403, keeps resultCode, logs it', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    const { status, json } = respond(
      new BusinessException('4030', 'Accountant role is required'),
    );

    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ resultCode: '4030' }),
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('"eventType":"security_access_denied"'),
    );
    warn.mockRestore();
  });

  it('answers a missing record with 404 without a security event', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    const { status } = respond(new BusinessException('4040', 'Not found'));

    expect(status).toHaveBeenCalledWith(404);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
