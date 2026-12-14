import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { isInvalidIdError } from '../pipes/parse-object-id.pipe';
import { BusinessException } from './business.exception';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(caught: unknown, host: ArgumentsHost) {
    // A malformed id that reached a query is the caller's mistake, not a
    // server error (F-047).
    const exception: unknown = isInvalidIdError(caught)
      ? new BusinessException('4000', 'Invalid id')
      : caught;
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const isHttpException = exception instanceof HttpException;
    const status = isHttpException ? exception.getStatus() : 500;
    if (status === 401 || status === 403 || status >= 500) {
      const event = {
        eventType:
          status === 401 || status === 403
            ? 'security_access_denied'
            : 'http_server_error',
        schemaVersion: 1,
        requestId: request.requestId,
        method: request.method,
        route:
          typeof request.route?.path === 'string'
            ? (request.baseUrl + request.route.path).replace(/\/+/g, '/')
            : 'unmatched',
        statusCode: status,
        ...(status >= 500
          ? {
              errorType:
                exception instanceof Error ? exception.name : typeof exception,
            }
          : {}),
        actorPublicId: request.authUser?.publicId ?? 'ANONYMOUS',
        actorRole: request.authUser?.role ?? 'ANONYMOUS',
      };
      const log =
        status >= 500
          ? this.logger.error.bind(this.logger)
          : this.logger.warn.bind(this.logger);
      log(JSON.stringify(event));
    }

    const exceptionResponse = isHttpException
      ? (exception.getResponse() as any)
      : undefined;
    const developerMessage = !isHttpException
      ? 'Internal server error'
      : typeof exceptionResponse === 'string'
        ? exceptionResponse
        : (exceptionResponse?.developerMessage ??
          (Array.isArray(exceptionResponse?.message)
            ? exceptionResponse.message.join(' | ')
            : (exceptionResponse?.message ?? exception.message)));

    res.status(status).json({
      // Always a string, like success responses and business codes (F-045).
      resultCode: String(exceptionResponse?.resultCode ?? status),
      resultStatus: 'Error',
      developerMessage,
      ...(exceptionResponse?.data ? { data: exceptionResponse.data } : {}),
    });
  }
}
