import { PipeTransform } from '@nestjs/common';
import { Types } from 'mongoose';
import { BusinessException } from '../exceptions/business.exception';

/**
 * Rejects a path parameter that is not a 24-character hex ObjectId with 400
 * (F-047), before it reaches a `_id` query and fails there with a 500.
 */
export class ParseObjectIdPipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    if (typeof value !== 'string' || !/^[0-9a-fA-F]{24}$/.test(value)) {
      throw new BusinessException('4000', 'Invalid id');
    }
    return value;
  }
}

/** True for an id-cast failure from Mongoose or the BSON library. */
export function isInvalidIdError(error: unknown): boolean {
  if (error instanceof Types.ObjectId) return false;
  const name = (error as { name?: unknown } | null)?.name;
  const kind = (error as { kind?: unknown } | null)?.kind;
  return (name === 'CastError' && kind === 'ObjectId') || name === 'BSONError';
}
