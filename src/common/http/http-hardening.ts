import helmet from 'helmet';
import { json, urlencoded } from 'express';
import type {
  ErrorRequestHandler,
  NextFunction,
  Request,
  RequestHandler,
  Response,
} from 'express';
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

/** Body limit for every route except the ones in LARGE_BODY_ROUTES (F-053). */
export const DEFAULT_BODY_LIMIT = '1mb';

/**
 * Vehicle documents arrive as a base64 data URL; 8 MB covers the 5 MB file
 * limit after Base64 overhead. Only these routes get the large limit.
 */
export const LARGE_BODY_LIMIT = '8mb';
export const LARGE_BODY_ROUTES: readonly RegExp[] = [
  /^\/api\/vehicles\/customer\/[^/]+\/[^/]+\/documents\/?$/,
];

const isLargeBodyRoute = (request: Request) =>
  request.method === 'POST' &&
  LARGE_BODY_ROUTES.some((route) => route.test(request.path));

/** Picks the body limit by route: large for uploads, small elsewhere. */
export function bodyParsers(): RequestHandler[] {
  const pick =
    (large: RequestHandler, small: RequestHandler): RequestHandler =>
    (request, response, next) =>
      (isLargeBodyRoute(request) ? large : small)(request, response, next);

  return [
    pick(
      json({ limit: LARGE_BODY_LIMIT }),
      json({ limit: DEFAULT_BODY_LIMIT }),
    ),
    pick(
      urlencoded({ extended: true, limit: LARGE_BODY_LIMIT }),
      urlencoded({ extended: true, limit: DEFAULT_BODY_LIMIT }),
    ),
  ];
}

/**
 * Body-parser errors happen before Nest routing, so the global exception
 * filter never sees them. Answer them in the same envelope.
 */
export const bodyParserErrorHandler: ErrorRequestHandler = (
  error: unknown,
  _request: Request,
  response: Response,
  next: NextFunction,
) => {
  const { type, status } = (error ?? {}) as { type?: string; status?: number };
  if (type === 'entity.too.large') {
    response.status(413).json({
      resultCode: '413',
      resultStatus: 'Error',
      developerMessage: 'Request body is too large',
    });
    return;
  }
  if (type === 'entity.parse.failed') {
    response.status(400).json({
      resultCode: '4000',
      resultStatus: 'Error',
      developerMessage: 'Request body is not valid JSON',
    });
    return;
  }
  if (status && status >= 400 && status < 500) {
    response.status(status).json({
      resultCode: String(status),
      resultStatus: 'Error',
      developerMessage: 'Invalid request body',
    });
    return;
  }
  next(error);
};

/**
 * Security headers. The API answers JSON, and the print routes return HTML
 * that the client writes into its own window, so helmet's defaults fit.
 */
export const securityHeaders = (): RequestHandler => helmet();

/**
 * CORS allow-list from CORS_ORIGINS (comma separated). Unset means no CORS
 * headers at all: the client is served from the same origin or through a
 * proxy, and browsers block other origins.
 */
export function corsOptions(raw: string | undefined): CorsOptions | null {
  const origins = (raw ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);
  if (!origins.length) {
    return null;
  }
  return {
    origin: origins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    exposedHeaders: ['x-request-id'],
    maxAge: 600,
  };
}
