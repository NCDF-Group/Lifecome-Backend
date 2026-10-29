import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PatientSessionService } from './patient-session.service';

const IDLE_SECONDS = 15 * 60;
const MAX_SECONDS = 12 * 60 * 60;
const NOW = new Date('2026-10-28T12:00:00Z').getTime();

type Row = {
  id: string;
  userAccountId: string;
  lastActivityAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  revokedReason: string | null;
  createdAt: Date;
};

/** Just enough of the Drizzle query builder for PatientSessionService, backed by one row. */
function fakeDb(row: Row | undefined) {
  const updates: Partial<Row>[] = [];
  const db = {
    updates,
    select: () => ({ from: () => ({ where: () => Promise.resolve(row ? [row] : []) }) }),
    insert: () => ({
      values: (values: Partial<Row>) => ({
        returning: () =>
          Promise.resolve([{ id: 'new-session', revokedAt: null, revokedReason: null, createdAt: new Date(NOW), ...values }]),
      }),
    }),
    update: () => ({
      set: (values: Partial<Row>) => {
        updates.push(values);
        const applied = row ? { ...row, ...values } : undefined;
        const result = Promise.resolve(undefined) as Promise<undefined> & { returning: () => Promise<Row[]> };
        return { where: () => Object.assign(result, { returning: () => Promise.resolve(applied ? [applied] : []) }) };
      },
    }),
  };
  return db;
}

const config = { patientSessionIdleTimeoutSeconds: IDLE_SECONDS, patientSessionMaxSeconds: MAX_SECONDS } as never;

function session(overrides: Partial<Row> = {}): Row {
  return {
    id: 'session-1',
    userAccountId: 'account-1',
    lastActivityAt: new Date(NOW - 5 * 60_000),
    expiresAt: new Date(NOW + 60 * 60_000),
    revokedAt: null,
    revokedReason: null,
    createdAt: new Date(NOW - 60 * 60_000),
    ...overrides,
  };
}

describe('PatientSessionService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('starts a session with the absolute lifetime and idle timeout from config', async () => {
    const service = new PatientSessionService(fakeDb(undefined) as never, config);
    const status = await service.start('account-1');

    expect(status.sessionId).toBe('new-session');
    expect(status.idleTimeoutSeconds).toBe(IDLE_SECONDS);
    expect(status.expiresAt.getTime()).toBe(NOW + MAX_SECONDS * 1000);
    expect(status.idleExpiresAt.getTime()).toBe(NOW + IDLE_SECONDS * 1000);
  });

  it('accepts an active session and records activity when the last write is over a minute old', async () => {
    const db = fakeDb(session());
    const status = await new PatientSessionService(db as never, config).validate('session-1', 'account-1');

    expect(db.updates).toEqual([{ lastActivityAt: new Date(NOW) }]);
    expect(status.idleExpiresAt.getTime()).toBe(NOW + IDLE_SECONDS * 1000);
  });

  it('skips the activity write for requests within a minute of the last one', async () => {
    const db = fakeDb(session({ lastActivityAt: new Date(NOW - 20_000) }));
    await new PatientSessionService(db as never, config).validate('session-1', 'account-1');

    expect(db.updates).toEqual([]);
  });

  it('always records activity on an explicit refresh', async () => {
    const db = fakeDb(session({ lastActivityAt: new Date(NOW - 20_000) }));
    await new PatientSessionService(db as never, config).validate('session-1', 'account-1', { forceTouch: true });

    expect(db.updates).toEqual([{ lastActivityAt: new Date(NOW) }]);
  });

  it('times out and revokes a session idle for longer than the timeout', async () => {
    const db = fakeDb(session({ lastActivityAt: new Date(NOW - IDLE_SECONDS * 1000) }));
    const service = new PatientSessionService(db as never, config);

    await expect(service.validate('session-1', 'account-1')).rejects.toMatchObject({ code: 'SESSION_TIMEOUT' });
    expect(db.updates[0]).toMatchObject({ revokedReason: 'idle_timeout' });
  });

  it('keeps reporting a timed-out session as a timeout', async () => {
    const db = fakeDb(session({ revokedAt: new Date(NOW - 1000), revokedReason: 'idle_timeout' }));
    await expect(new PatientSessionService(db as never, config).validate('session-1', 'account-1')).rejects.toMatchObject({
      code: 'SESSION_TIMEOUT',
    });
  });

  it('refuses a signed-out session', async () => {
    const db = fakeDb(session({ revokedAt: new Date(NOW - 1000), revokedReason: 'logout' }));
    await expect(new PatientSessionService(db as never, config).validate('session-1', 'account-1')).rejects.toMatchObject({
      code: 'SESSION_REVOKED',
    });
  });

  it('refuses a session past its absolute lifetime, however active', async () => {
    const db = fakeDb(session({ lastActivityAt: new Date(NOW - 1000), expiresAt: new Date(NOW) }));
    await expect(new PatientSessionService(db as never, config).validate('session-1', 'account-1')).rejects.toMatchObject({
      code: 'SESSION_EXPIRED',
    });
  });

  it('refuses an unknown session', async () => {
    await expect(new PatientSessionService(fakeDb(undefined) as never, config).validate('missing', 'account-1')).rejects.toMatchObject({
      code: 'SESSION_REVOKED',
    });
  });

  it('never reports an idle deadline past the absolute expiry', async () => {
    const db = fakeDb(session({ expiresAt: new Date(NOW + 5 * 60_000) }));
    const status = await new PatientSessionService(db as never, config).validate('session-1', 'account-1');

    expect(status.idleExpiresAt.getTime()).toBe(NOW + 5 * 60_000);
  });
});
