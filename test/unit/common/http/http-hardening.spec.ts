import express from 'express';
import request from 'supertest';
import {
  bodyParserErrorHandler,
  bodyParsers,
  corsOptions,
  securityHeaders,
} from 'src/common/http/http-hardening';

/** C10 (F-050, F-053). */
describe('HTTP hardening', () => {
  const app = express();
  app.use(securityHeaders());
  app.use(...bodyParsers());
  app.use(bodyParserErrorHandler);
  app.post('/api/*splat', (req, res) => {
    res.json({ received: JSON.stringify(req.body).length });
  });

  const bodyOfSize = (bytes: number) => ({ content: 'x'.repeat(bytes) });

  it('sends security headers', async () => {
    const response = await request(app).post('/api/anything').send({});
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('refuses a 2 MB body on an ordinary route with 413 in the envelope', async () => {
    const response = await request(app)
      .post('/api/quotation/create')
      .send(bodyOfSize(2 * 1024 * 1024));
    expect(response.status).toBe(413);
    expect(response.body).toEqual({
      resultCode: '413',
      resultStatus: 'Error',
      developerMessage: 'Request body is too large',
    });
  });

  it('accepts a 2 MB body on the vehicle document upload', async () => {
    const response = await request(app)
      .post('/api/vehicles/customer/BKK/1AB1234/documents')
      .send(bodyOfSize(2 * 1024 * 1024));
    expect(response.status).toBe(200);
  });

  it('still refuses more than 8 MB on the upload', async () => {
    const response = await request(app)
      .post('/api/vehicles/customer/BKK/1AB1234/documents')
      .send(bodyOfSize(9 * 1024 * 1024));
    expect(response.status).toBe(413);
  });

  it('answers malformed JSON with 400 in the envelope', async () => {
    const response = await request(app)
      .post('/api/anything')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(response.status).toBe(400);
    expect(response.body.resultCode).toBe('4000');
  });

  describe('corsOptions', () => {
    it('is off when CORS_ORIGINS is unset or blank', () => {
      expect(corsOptions(undefined)).toBeNull();
      expect(corsOptions(' , ')).toBeNull();
    });

    it('allows only the listed origins, with credentials', () => {
      const options = corsOptions(
        'https://app.example.com/, https://admin.example.com',
      );
      expect(options?.origin).toEqual([
        'https://app.example.com',
        'https://admin.example.com',
      ]);
      expect(options?.credentials).toBe(true);
    });
  });
});
