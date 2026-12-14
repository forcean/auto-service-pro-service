jest.mock('src/routes/auth/services/auth.service', () => ({
  AuthService: class AuthService {},
}));

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types';
import { AuthController } from 'src/routes/auth/auth.controller';
import { AuthService } from 'src/routes/auth/services/auth.service';
import {
  AUTH_THROTTLE_LIMIT,
  AUTH_THROTTLE_TTL_MS,
  LOGIN_THROTTLE_LIMIT,
} from 'src/routes/auth/constants/auth.constant';

describe('AuthController rate limit (F-004)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const authService = {
      loginByPublicId: jest.fn().mockResolvedValue({
        accessToken: 'a',
        refreshToken: 'r',
        accessTokenExpiresDt: expiresAt,
        refreshTokenExpiresDt: expiresAt,
      }),
    };
    const moduleRef = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot([
          { ttl: AUTH_THROTTLE_TTL_MS, limit: AUTH_THROTTLE_LIMIT },
        ]),
      ],
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(() => app.close());

  it('rejects login attempts beyond the per-minute limit with 429', async () => {
    const body = { publicId: 'staff-1', painTextPassword: 'x' };
    for (let attempt = 0; attempt < LOGIN_THROTTLE_LIMIT; attempt++) {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send(body)
        .expect(201);
    }

    await request(app.getHttpServer())
      .post('/auth/login')
      .send(body)
      .expect(429);
  });
});
