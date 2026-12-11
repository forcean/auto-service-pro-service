import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Opens a route to callers without a session. Every other route requires a
 * signed-in user (F-010): use this only for login and token endpoints.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
