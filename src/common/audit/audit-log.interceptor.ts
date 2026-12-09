import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { catchError, from, mergeMap, Observable, throwError } from 'rxjs';
import { AuditLogService } from './audit-log.service';
import { AUDIT_READ_KEY } from './audit-read.decorator';

const MUTATING_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

@Injectable()
export class AuditLogInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditLogInterceptor.name);

  constructor(
    private readonly auditLog: AuditLogService,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const isAuditedRead = this.reflector.getAllAndOverride<boolean>(
      AUDIT_READ_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!MUTATING_METHODS.has(request.method.toUpperCase()) && !isAuditedRead) {
      return next.handle();
    }

    const startedAt = Date.now();
    const routePath =
      typeof request.route?.path === 'string'
        ? request.route.path
        : request.path.split('?')[0];
    const route = (request.baseUrl + routePath).replace(/\/+/g, '/');
    const segments = route.split('/').filter(Boolean);
    const resource = segments[segments[0] === 'api' ? 1 : 0] ?? 'root';
    const resourceId = this.safeResourceId(request);
    const actor = request.authUser;

    const record = (statusCode: number) =>
      this.writeSafely({
        actorId: actor?.id,
        actorPublicId: actor?.publicId ?? 'ANONYMOUS',
        actorRole: actor?.role ?? 'ANONYMOUS',
        method: request.method.toUpperCase(),
        action: request.method.toUpperCase() + ' ' + route,
        resource,
        ...(resourceId ? { resourceId } : {}),
        requestId: request.requestId,
        changedFields: this.changedFields(request.body),
        durationMs: Date.now() - startedAt,
        outcome: statusCode < 400 ? 'SUCCESS' : 'FAILURE',
        statusCode,
      });

    return next.handle().pipe(
      mergeMap((data) =>
        from(record(response.statusCode)).pipe(mergeMap(() => [data])),
      ),
      catchError((error: unknown) => {
        const statusCode =
          error instanceof HttpException ? error.getStatus() : 500;
        return from(record(statusCode)).pipe(
          mergeMap(() => throwError(() => error)),
        );
      }),
    );
  }

  private changedFields(body: unknown): string[] {
    const fields = new Set<string>();
    const sensitiveField =
      /(password|token|secret|authorization|phone|tax|billingaddress)/i;

    const visit = (value: unknown, prefix: string, depth: number): void => {
      if (fields.size >= 50 || depth > 4) return;
      if (Array.isArray(value)) {
        if (value.length === 0 && prefix) fields.add(prefix);
        for (const item of value)
          visit(item, prefix ? prefix + '[]' : '', depth + 1);
        return;
      }
      if (value && typeof value === 'object') {
        const entries = Object.entries(value as Record<string, unknown>);
        if (entries.length === 0 && prefix && !sensitiveField.test(prefix))
          fields.add(prefix);
        for (const [key, child] of entries) {
          if (sensitiveField.test(key)) continue;
          const path = prefix ? prefix + '.' + key : key;
          if (child && typeof child === 'object') visit(child, path, depth + 1);
          else fields.add(path);
          if (fields.size >= 50) return;
        }
        return;
      }
      if (prefix && !sensitiveField.test(prefix)) fields.add(prefix);
    };

    visit(body, '', 0);
    return [...fields].slice(0, 50);
  }

  private safeResourceId(request: Request): string | undefined {
    const candidates = Object.values(request.params ?? {}).filter(
      (value): value is string => typeof value === 'string',
    );
    const documentId = candidates.find(
      (value) =>
        /^[a-fA-F0-9]{24}$/.test(value) || /^[A-Z]{2}\d{10,}$/.test(value),
    );
    if (documentId) return documentId;
    // Vehicle routes are keyed by province and plate rather than an id.
    const { province, licensePlate } = request.params ?? {};
    return typeof province === 'string' && typeof licensePlate === 'string'
      ? `${province}/${licensePlate}`
      : undefined;
  }

  private async writeSafely(
    event: Parameters<AuditLogService['record']>[0],
  ): Promise<void> {
    try {
      await this.auditLog.record(event);
    } catch {
      this.logger.error(
        JSON.stringify({
          eventType: 'audit_persistence_failure',
          schemaVersion: 1,
          requestId: event.requestId,
          resource: event.resource,
          action: event.action,
          message: 'Unable to persist an audit event to MongoDB',
        }),
      );
    }
  }
}
