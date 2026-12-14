import {
  Controller,
  ForbiddenException,
  Get,
  INestApplication,
  UseInterceptors,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { BusinessException } from '../exceptions/business.exception';
import { HttpExceptionFilter } from '../exceptions/http-exception.filter';
import { ResponseResultCode } from './response.decorator';
import { ResponseInterceptor } from './response.interceptor';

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

  it('spells resultStatus correctly on success and keeps the old spelling for now', async () => {
    const res = await request(app.getHttpServer())
      .get('/envelope/ok')
      .expect(200);

    expect(res.body).toEqual(
      expect.objectContaining({
        resultCode: '2000',
        resultStatus: 'Success',
        resultSatatus: 'Success',
        resultData: { value: 1 },
      }),
    );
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
});
