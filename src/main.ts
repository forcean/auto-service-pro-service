import { randomUUID } from 'crypto';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { StructuredLogger } from './common/logging/structured-logger.service';
import 'dotenv/config';
import { HttpExceptionFilter } from './common/exceptions/http-exception.filter';
import { AppValidationPipe } from './common/pipes/app-validation.pipe';
import type { NextFunction, Request, Response } from 'express';
import {
  bodyParserErrorHandler,
  bodyParsers,
  corsOptions,
  securityHeaders,
} from './common/http/http-hardening';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    logger: new StructuredLogger(),
  });
  app.use((request: Request, response: Response, next: NextFunction) => {
    const providedId = request.get('x-request-id')?.trim();
    const requestId =
      providedId && /^[A-Za-z0-9._:-]{1,128}$/.test(providedId)
        ? providedId
        : randomUUID();
    request.requestId = requestId;
    response.setHeader('x-request-id', requestId);
    next();
  });
  // Behind a reverse proxy every request shares the proxy's IP, which would
  // make the login rate limit apply to all users at once. Set TRUST_PROXY to
  // the number of proxy hops (e.g. 1) or an Express trust-proxy value.
  const trustProxy = process.env.TRUST_PROXY?.trim();
  if (trustProxy) {
    app.set(
      'trust proxy',
      /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy,
    );
  }
  // F-050 / F-053: security headers, CORS allow-list, per-route body limits.
  app.use(securityHeaders());
  const cors = corsOptions(process.env.CORS_ORIGINS);
  if (cors) {
    app.enableCors(cors);
  }
  app.use(...bodyParsers());
  app.use(bodyParserErrorHandler);
  app.useGlobalPipes(new AppValidationPipe());
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  app.useGlobalFilters(new HttpExceptionFilter());
  // Finish in-flight requests and close the database cleanly on SIGTERM.
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3000);
}

bootstrap().catch((error: unknown) => {
  // Bad configuration or a standalone MongoDB end up here (F-051, F-016).
  new Logger('Bootstrap').error(
    error instanceof Error ? error.message : 'Startup failed',
  );
  process.exit(1);
});
