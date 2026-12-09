import { Injectable } from '@nestjs/common';
import type { LoggerService } from '@nestjs/common';

type StructuredFields = Record<string, unknown>;

@Injectable()
export class StructuredLogger implements LoggerService {
  log(message: unknown, ...optionalParams: unknown[]): void {
    this.write('info', message, optionalParams);
  }
  error(message: unknown, ...optionalParams: unknown[]): void {
    this.write('error', message, optionalParams);
  }
  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.write('warn', message, optionalParams);
  }
  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.write('debug', message, optionalParams);
  }
  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.write('verbose', message, optionalParams);
  }
  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.write('fatal', message, optionalParams);
  }

  private write(
    level: string,
    message: unknown,
    optionalParams: unknown[],
  ): void {
    const context = [...optionalParams]
      .reverse()
      .find((value): value is string => typeof value === 'string');
    const fields = this.normalize(message);
    const entry = {
      ...fields,
      timestamp: new Date().toISOString(),
      level,
      service: 'autoservice-pro-service',
      ...(context && typeof fields.context !== 'string' ? { context } : {}),
    };
    const output = JSON.stringify(entry) + String.fromCharCode(10);
    const stream =
      level === 'error' || level === 'fatal' ? process.stderr : process.stdout;
    stream.write(output);
  }

  private normalize(message: unknown): StructuredFields {
    if (typeof message === 'string') {
      try {
        const parsed: unknown = JSON.parse(message);
        if (
          parsed !== null &&
          typeof parsed === 'object' &&
          !Array.isArray(parsed)
        ) {
          return parsed as StructuredFields;
        }
      } catch {
        // Keep ordinary Nest messages searchable without exposing request payloads.
      }
      return { message };
    }
    if (message instanceof Error) {
      return { message: message.message, error: { name: message.name } };
    }
    if (
      message !== null &&
      typeof message === 'object' &&
      !Array.isArray(message)
    ) {
      return { message };
    }
    return { message: String(message ?? '') };
  }
}
