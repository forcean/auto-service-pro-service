import { of, lastValueFrom } from 'rxjs';
import { Reflector } from '@nestjs/core';
import { AuditLogInterceptor } from 'src/common/audit/audit-log.interceptor';
import { AUDIT_READ_KEY } from 'src/common/audit/audit-read.decorator';

describe('AuditLogInterceptor read auditing (D8)', () => {
  const build = (method: string, isAuditedRead: boolean) => {
    const auditLog = { record: jest.fn().mockResolvedValue(undefined) };
    const reflector = {
      getAllAndOverride: jest.fn((key: string) =>
        key === AUDIT_READ_KEY ? isAuditedRead : undefined,
      ),
    };
    const request = {
      method,
      baseUrl: '',
      path: '/vehicles/customer/Bangkok/1AB234/documents',
      route: { path: '/vehicles/customer/:province/:licensePlate/documents' },
      params: { province: 'Bangkok', licensePlate: '1AB234' },
      authUser: { id: 'u-1', publicId: 'staff-1', role: 'SAL' },
      body: {},
    };
    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({ statusCode: 200 }),
      }),
      getHandler: () => undefined,
      getClass: () => undefined,
    };
    const interceptor = new AuditLogInterceptor(
      auditLog as any,
      reflector as unknown as Reflector,
    );
    const run = () =>
      lastValueFrom(
        interceptor.intercept(context as any, { handle: () => of('ok') }),
      );
    return { auditLog, run };
  };

  it('records a read marked with @AuditRead', async () => {
    const { auditLog, run } = build('GET', true);

    await run();

    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        actorPublicId: 'staff-1',
        resourceId: 'Bangkok/1AB234',
        outcome: 'SUCCESS',
      }),
    );
  });

  it('does not record ordinary reads', async () => {
    const { auditLog, run } = build('GET', false);

    await run();

    expect(auditLog.record).not.toHaveBeenCalled();
  });
});
