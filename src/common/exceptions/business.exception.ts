import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Result-code families whose meaning is consistent across the code base. The
 * 401x family is not: 4011 and 4012 are also used for failed writes, so only
 * 4013 (no authenticated user) maps to 401.
 */
const STATUS_BY_CODE_PREFIX: Readonly<Record<string, HttpStatus>> = {
  '403': HttpStatus.FORBIDDEN,
  '404': HttpStatus.NOT_FOUND,
  '409': HttpStatus.CONFLICT,
};

const STATUS_BY_CODE: Readonly<Record<string, HttpStatus>> = {
  '4013': HttpStatus.UNAUTHORIZED,
};

/**
 * F-011: the HTTP status a result code implies when the caller gives none.
 * Anything without a known meaning stays 400, as before.
 */
export function defaultStatusForResultCode(resultCode: string): HttpStatus {
  return (
    STATUS_BY_CODE[resultCode] ??
    STATUS_BY_CODE_PREFIX[resultCode.slice(0, 3)] ??
    HttpStatus.BAD_REQUEST
  );
}

export class BusinessException extends HttpException {
  constructor(
    public readonly resultCode: string,
    message: string,
    status: HttpStatus = defaultStatusForResultCode(resultCode),
  ) {
    super(
      {
        resultCode,
        developerMessage: message,
      },
      status,
    );
  }
}
