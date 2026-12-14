import { plainToInstance, Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  validateSync,
} from 'class-validator';

/** Shortest JWT secret accepted in production (HS256 wants >= 256 bits). */
export const MIN_PRODUCTION_SECRET_LENGTH = 32;

const toBoolean = ({ value }: { value: unknown }): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

/** Environment the app needs at startup (F-051). */
export class EnvironmentVariables {
  @IsString()
  @Matches(/^mongodb(\+srv)?:\/\//, {
    message: 'MONGO_URI must start with mongodb:// or mongodb+srv://',
  })
  MONGO_URI!: string;

  @IsString()
  @IsNotEmpty()
  JWT_SECRET!: string;

  @IsString()
  @IsNotEmpty()
  JWT_REFRESH_SECRET!: string;

  @IsOptional()
  @IsIn(['development', 'test', 'production'])
  NODE_ENV?: 'development' | 'test' | 'production';

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? Number(value) : value,
  )
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT?: number;

  @IsOptional()
  @IsString()
  TRUST_PROXY?: string;

  @IsOptional()
  @IsString()
  SYS_OWNER_CREATE_KEY?: string;

  /** Browser origins allowed to call the API, comma separated (F-050). */
  @IsOptional()
  @IsString()
  CORS_ORIGINS?: string;

  /**
   * Transactions need a replica set (F-016). Only for local work on a
   * standalone server: startup then warns instead of failing.
   */
  @IsOptional()
  @Transform(toBoolean)
  @IsIn([true, false])
  MONGO_ALLOW_STANDALONE?: boolean;
}

/** Rules that span several variables. */
function crossFieldErrors(env: EnvironmentVariables): string[] {
  const errors: string[] = [];
  if (env.JWT_SECRET === env.JWT_REFRESH_SECRET) {
    errors.push('JWT_SECRET and JWT_REFRESH_SECRET must differ');
  }
  if (env.NODE_ENV === 'production') {
    for (const key of ['JWT_SECRET', 'JWT_REFRESH_SECRET'] as const) {
      if (env[key].length < MIN_PRODUCTION_SECRET_LENGTH) {
        errors.push(
          `${key} must be at least ${MIN_PRODUCTION_SECRET_LENGTH} characters in production`,
        );
      }
    }
    if (env.MONGO_ALLOW_STANDALONE) {
      errors.push('MONGO_ALLOW_STANDALONE is not allowed in production');
    }
  }
  return errors;
}

/**
 * ConfigModule `validate` hook: the app refuses to start with a missing or
 * malformed variable, naming each problem. Values are never echoed.
 */
export function validateEnvironment(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const env = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: false,
  });
  const fieldErrors = validateSync(env, {
    skipMissingProperties: false,
  }).flatMap((error) => Object.values(error.constraints ?? {}));
  const errors = fieldErrors.length ? fieldErrors : crossFieldErrors(env);
  if (errors.length) {
    throw new Error(`Invalid environment:\n- ${errors.join('\n- ')}`);
  }
  return env;
}
