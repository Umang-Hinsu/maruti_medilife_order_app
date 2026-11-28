import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app, { createApp } from '../src/app.js';
import { getDatabase } from '../src/db/client.js';

describe('GET /api/v1/health', () => {
  it('reports liveness through the Vercel entry point', async () => {
    await request(app).get('/api/v1/health')
      .expect(200, { data: { status: 'ok' } })
      .expect('Cache-Control', 'no-store')
      .expect('X-Content-Type-Options', 'nosniff');
  });

  it('allows the configured browser origin only', async () => {
    const origin = 'https://frontend.example';
    const configuredApp = createApp(origin);
    await request(configuredApp).options('/api/v1/health')
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'GET')
      .expect(204)
      .expect('Access-Control-Allow-Origin', origin);
    const response = await request(configuredApp).get('/api/v1/health')
      .set('Origin', 'https://other.example')
      .expect(200);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('uses the JSON contract for unknown routes', async () => {
    await request(app).get('/api/v1/missing')
      .expect(404, { error: { code: 'NOT_FOUND', message: 'Route not found' } });
  });

  it('returns a safe JSON error for malformed request bodies', async () => {
    await request(app).post('/api/v1/orders')
      .set('Content-Type', 'application/json')
      .send('{"invalid":')
      .expect('Cache-Control', 'private, no-store')
      .expect(400, { error: { code: 'BAD_REQUEST', message: 'Invalid request body' } });
  });

  it('rejects oversized JSON before accessing the production database client', async () => {
    expect(() => getDatabase()).toThrow('Tests must inject an isolated database');
    await request(app).post('/api/v1/orders')
      .send({ notes: 'a'.repeat(102_401) })
      .expect('Cache-Control', 'private, no-store')
      .expect(413, { error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' } });
  });
});
