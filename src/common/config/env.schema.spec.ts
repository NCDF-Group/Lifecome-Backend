import { describe, expect, it } from 'vitest';

import { LIVE_PATIENT_APP_URL, validateEnv } from './env.schema';

const required = {
  DATABASE_URL: 'postgres://lifecome:secret@localhost:5432/lifecome',
  SESSION_JWT_SECRET: 'a-session-secret-long-enough',
  STAFF_JWT_SECRET: 'a-staff-secret-long-enough',
};

describe('the patient app address used in emails and Stripe returns', () => {
  it('is the live site in production when it is not set', () => {
    expect(validateEnv({ ...required, NODE_ENV: 'production' }).PATIENT_APP_URL).toBe(LIVE_PATIENT_APP_URL);
    expect(validateEnv({ ...required, NODE_ENV: 'production', PATIENT_APP_URL: '' }).PATIENT_APP_URL).toBe(LIVE_PATIENT_APP_URL);
  });

  it('is the local app in development when it is not set', () => {
    expect(validateEnv({ ...required, NODE_ENV: 'development' }).PATIENT_APP_URL).toBe('http://localhost:3000');
  });

  it('keeps an address that is set', () => {
    expect(validateEnv({ ...required, NODE_ENV: 'production', PATIENT_APP_URL: 'https://staging.lifecomelive.com' }).PATIENT_APP_URL).toBe(
      'https://staging.lifecomelive.com',
    );
  });

  it('refuses to start production with a local address', () => {
    expect(() => validateEnv({ ...required, NODE_ENV: 'production', PATIENT_APP_URL: 'http://localhost:3000' })).toThrow(/PATIENT_APP_URL/);
  });
});
