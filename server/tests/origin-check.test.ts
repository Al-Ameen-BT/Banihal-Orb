import { describe, it, expect } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { env } from '../src/config/env';

// Unmatched /api route: past the check it stops at auth (401) without touching a DB.
const URL = '/api/definitely-not-a-route';

describe('CSRF origin check', () => {
  it('refuses a state-changing request from a foreign origin', async () => {
    const res = await request(app).post(URL).set('Origin', 'https://evil.example').send({});
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('CSRF_ORIGIN');
  });

  it('refuses the opaque "null" origin', async () => {
    const res = await request(app).delete(URL).set('Origin', 'null');
    expect(res.status).toBe(403);
  });

  it('allows the same host, an allow-listed origin, and no origin', async () => {
    const same = await request(app).post(URL).set('Host', 'orb.internal').set('Origin', 'https://orb.internal').send({});
    expect(same.status).not.toBe(403);
    const listed = await request(app).post(URL).set('Origin', env.ALLOWED_ORIGINS.split(',')[0].trim()).send({});
    expect(listed.status).not.toBe(403);
    const machine = await request(app).post(URL).send({});
    expect(machine.status).not.toBe(403);
  });

  it('leaves safe methods alone', async () => {
    const res = await request(app).get(URL).set('Origin', 'https://evil.example');
    expect(res.status).not.toBe(403);
  });
});
