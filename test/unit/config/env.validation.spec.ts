import 'reflect-metadata';
import { validateEnvironment } from 'src/config/env.validation';

describe('validateEnvironment (F-051)', () => {
  const valid = {
    MONGO_URI: 'mongodb://localhost:27017/autoservice?replicaSet=rs0',
    JWT_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
  };

  const errorFor = (env: Record<string, unknown>): string => {
    try {
      validateEnvironment(env);
    } catch (error) {
      return (error as Error).message;
    }
    return '';
  };

  it('accepts a complete environment and converts PORT to a number', () => {
    expect(validateEnvironment({ ...valid, PORT: '3001' }).PORT).toBe(3001);
  });

  it.each(['MONGO_URI', 'JWT_SECRET', 'JWT_REFRESH_SECRET'])(
    'refuses to start without %s',
    (key) => {
      const env: Record<string, unknown> = { ...valid };
      delete env[key];
      expect(errorFor(env)).toContain(key);
    },
  );

  it('refuses a MONGO_URI that is not a MongoDB connection string', () => {
    expect(errorFor({ ...valid, MONGO_URI: 'localhost:27017' })).toContain(
      'MONGO_URI',
    );
  });

  it('refuses identical access and refresh secrets', () => {
    expect(
      errorFor({ ...valid, JWT_REFRESH_SECRET: valid.JWT_SECRET }),
    ).toContain('must differ');
  });

  it('requires long secrets and a replica set in production', () => {
    const message = errorFor({
      ...valid,
      NODE_ENV: 'production',
      JWT_SECRET: 'short-secret',
      MONGO_ALLOW_STANDALONE: 'true',
    });
    expect(message).toContain('JWT_SECRET must be at least 32');
    expect(message).toContain('MONGO_ALLOW_STANDALONE is not allowed');
  });

  it('allows short secrets outside production', () => {
    expect(
      errorFor({ ...valid, JWT_SECRET: 'dev-secret', NODE_ENV: 'development' }),
    ).toBe('');
  });

  it('never echoes a secret value in the error', () => {
    const message = errorFor({
      ...valid,
      NODE_ENV: 'production',
      JWT_SECRET: 'leaky-secret-value',
    });
    expect(message).not.toContain('leaky-secret-value');
  });
});
