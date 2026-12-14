import { applyDecorators } from '@nestjs/common';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

/** F-008: the rule every new account password must meet. */
export const PASSWORD_MIN_LENGTH = 8;
/** bcrypt ignores everything after 72 bytes, so longer input gives a false sense of strength. */
export const PASSWORD_MAX_LENGTH = 72;
const LETTER_AND_DIGIT = /^(?=.*\p{L})(?=.*\p{Nd}).*$/u;

/** bcrypt cost for stored passwords. */
export const PASSWORD_HASH_ROUNDS = 10;

/**
 * Validates a password that is about to be stored: 8–72 characters with at
 * least one letter and one digit. Not for login, where old passwords that
 * predate the rule must still work.
 */
export function IsAccountPassword(): PropertyDecorator {
  return applyDecorators(
    IsString(),
    MinLength(PASSWORD_MIN_LENGTH, {
      message: `password must be at least ${PASSWORD_MIN_LENGTH} characters`,
    }),
    MaxLength(PASSWORD_MAX_LENGTH, {
      message: `password must be at most ${PASSWORD_MAX_LENGTH} characters`,
    }),
    Matches(LETTER_AND_DIGIT, {
      message: 'password must contain at least one letter and one digit',
    }),
  );
}
