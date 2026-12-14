import { readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { IS_PUBLIC_KEY } from 'src/common/auth/public.decorator';

// Every route needs a session except these (F-010). Adding a public route
// means adding it here on purpose.
const EXPECTED_PUBLIC_ROUTES = [
  'POST /auth/login',
  'POST /auth/refresh',
  'POST /auth/revoke',
  // Load-balancer probes (F-051); they reveal only up/down.
  'GET /health',
  'GET /health/ready',
];

const SRC_DIR = join(__dirname, '..', '..', '..', '..', 'src');

function findControllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return findControllerFiles(path);
    return name.endsWith('.controller.ts') ? [path] : [];
  });
}

type Constructor = new (...args: never[]) => unknown;

function isController(value: unknown): value is Constructor {
  return (
    typeof value === 'function' &&
    Reflect.hasMetadata(PATH_METADATA, value) &&
    Reflect.hasMetadata('__controller__', value)
  );
}

function joinPath(...parts: unknown[]): string {
  const segments = parts
    .flatMap((part): unknown[] => (Array.isArray(part) ? part : [part]))
    .filter((part): part is string => typeof part === 'string' && part !== '')
    .map((part) => part.replace(/^\/+|\/+$/g, ''))
    .filter((part) => part !== '');
  return `/${segments.join('/')}`;
}

function listRoutes(controller: Constructor) {
  const isClassPublic = Reflect.getMetadata(IS_PUBLIC_KEY, controller) === true;
  const prefix: unknown = Reflect.getMetadata(PATH_METADATA, controller);
  const prototype = controller.prototype as Record<string, unknown>;

  return Object.getOwnPropertyNames(prototype)
    .map((name) => prototype[name])
    .filter(
      (handler): handler is (...args: unknown[]) => unknown =>
        typeof handler === 'function' &&
        Reflect.hasMetadata(METHOD_METADATA, handler),
    )
    .map((handler) => {
      const method =
        RequestMethod[
          Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod
        ];
      const path: unknown = Reflect.getMetadata(PATH_METADATA, handler);
      const isPublic =
        isClassPublic || Reflect.getMetadata(IS_PUBLIC_KEY, handler) === true;
      return { route: `${method} ${joinPath(prefix, path)}`, isPublic };
    });
}

describe('public routes (F-010)', () => {
  const controllers = findControllerFiles(SRC_DIR).flatMap((file) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const exported = require(file) as Record<string, unknown>;
    return Object.values(exported)
      .filter(isController)
      .map((controller) => ({ file: relative(SRC_DIR, file), controller }));
  });
  const routes = controllers.flatMap(({ controller }) =>
    listRoutes(controller),
  );

  it('finds the controllers', () => {
    expect(controllers.length).toBeGreaterThan(20);
    expect(routes.length).toBeGreaterThan(100);
  });

  it('opens only the auth endpoints to callers without a session', () => {
    const publicRoutes = routes
      .filter((route) => route.isPublic)
      .map((route) => route.route)
      .sort();
    expect(publicRoutes).toEqual([...EXPECTED_PUBLIC_ROUTES].sort());
  });
});
