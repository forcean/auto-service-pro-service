import type { Request } from 'express';

/** Reads a cookie as a string; any other value counts as missing. */
export function readCookie(req: Request, name: string): string | undefined {
  const value: unknown = (req.cookies as Record<string, unknown> | undefined)?.[
    name
  ];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
