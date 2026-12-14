import {
  Controller,
  ForbiddenException,
  Get,
  INestApplication,
  UseInterceptors,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { Types } from 'mongoose';
import { App } from 'supertest/types';
import { BusinessException } from 'src/common/exceptions/business.exception';
import { HttpExceptionFilter } from 'src/common/exceptions/http-exception.filter';
import { ResponseResultCode } from 'src/common/response/response.decorator';
import { ResponseInterceptor } from 'src/common/response/response.interceptor';

@Controller('envelope')
class EnvelopeController {
  @Get('ok')
  @UseInterceptors(ResponseInterceptor)
  @ResponseResultCode('2000')
  ok() {
    return { value: 1 };
  }

  @Get('http-error')
  httpError() {
    throw new ForbiddenException('Permission denied');
  }

  @Get('bad-id')
  badId() {
    return new Types.ObjectId('not-an-id');
  }

  @Get('business-error')
  businessError() {
    throw new BusinessException('4090', 'Conflict');
  }
}

describe('Response envelope (F-045)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [EnvelopeController],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
  });

  afterAll(() => app.close());

  it('spells resultStatus correctly on success and drops the old misspelling', async () => {
    const res = await request(app.getHttpServer())
      .get('/envelope/ok')
      .expect(200);

    expect(res.body).toEqual(
      expect.objectContaining({
        resultCode: '2000',
        resultStatus: 'Success',
        resultData: { value: 1 },
      }),
    );
    expect(res.body).not.toHaveProperty('resultSatatus');
  });

  it('sends resultCode as a string for a plain HTTP error', async () => {
    const res = await request(app.getHttpServer())
      .get('/envelope/http-error')
      .expect(403);

    expect(res.body).toEqual(
      expect.objectContaining({ resultCode: '403', resultStatus: 'Error' }),
    );
  });

  it('keeps a business code as it is', async () => {
    const res = await request(app.getHttpServer())
      .get('/envelope/business-error')
      .expect(409);

    expect(res.body).toEqual(
      expect.objectContaining({ resultCode: '4090', resultStatus: 'Error' }),
    );
  });

  it('answers 400, not 500, when a malformed id reaches a query (F-047)', async () => {
    const res = await request(app.getHttpServer())
      .get('/envelope/bad-id')
      .expect(400);

    expect(res.body).toEqual(
      expect.objectContaining({ resultCode: '4000', resultStatus: 'Error' }),
    );
  });
});
