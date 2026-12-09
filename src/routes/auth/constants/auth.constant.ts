//token
export const TOKEN_EXPIRE = 3600;
export const TOKEN_REFRESH_EXPIRE = 604800;
export const TOKEN_SECRET = 'JWT_SECRET';
export const TOKEN_REFRESH_SECRET = 'JWT_REFRESH_SECRET';

//login
/** Same answer for unknown user, wrong password and inactive account. */
export const INVALID_CREDENTIALS_CODE = '4010';
export const INVALID_CREDENTIALS_MESSAGE = 'Invalid user ID or password';
/**
 * bcrypt hash of a random throwaway value. Compared against when the user
 * does not exist, so a login takes the same time either way. Not a secret.
 */
export const DUMMY_PASSWORD_HASH =
  '$2b$10$JPkoWq40tFiN9Ke1h2HfSOv.x7bZDZsYEtf6Ka.wKx2ZBcaWwMs6K';

//rate limit (per client IP)
export const AUTH_THROTTLE_TTL_MS = 60_000;
export const AUTH_THROTTLE_LIMIT = 20;
export const LOGIN_THROTTLE_LIMIT = 5;

//session
/** Only this algorithm is accepted when verifying tokens. */
export const JWT_ALGORITHM = 'HS256' as const;
/** Refresh token unknown, already used, revoked or past the session end. */
export const INVALID_SESSION_CODE = '4014';
export const INVALID_SESSION_MESSAGE = 'Session expired. Please log in again';
