import { describe, expect, it } from 'vitest';

import type { Database } from '../../db/client';
import { ClinicianService } from './clinician.service';

const HOUR_MS = 60 * 60 * 1000;
const inHours = (hours: number) => new Date(Date.now() + hours * HOUR_MS);

/**
 * Each `select` resolves to the next queued result (the account lookup, then the times already
 * offered); `insert` hands back what was inserted, so tests can see exactly what was saved.
 */
function fakeDb(existingSlots: { startsAt: Date; durationMinutes: number }[]) {
  const results: unknown[][] = [[{ providerId: 'provider-1', status: 'active' }], existingSlots];
  const inserted: unknown[] = [];
  const db = {
    select: () => ({ from: () => ({ where: () => Promise.resolve(results.shift() ?? []) }) }),
    insert: () => ({
      values: (rows: unknown[]) => ({
        returning: () => {
          inserted.push(...rows);
          return Promise.resolve(rows);
        },
      }),
    }),
  } as unknown as Database;
  return { db, inserted };
}

describe('ClinicianService.createSlots', () => {
  it('saves every time when none overlap', async () => {
    const { db, inserted } = fakeDb([]);
    const service = new ClinicianService(db);

    const starts = [inHours(24), inHours(24.5), inHours(25)].map((date) => date.toISOString());
    await service.createSlots('staff-1', { startsAt: starts, durationMinutes: 30 });

    expect(inserted).toHaveLength(3);
    expect(inserted[0]).toMatchObject({ providerId: 'provider-1', durationMinutes: 30, clinicId: null });
  });

  it('refuses a time in the past', async () => {
    const { db, inserted } = fakeDb([]);
    const service = new ClinicianService(db);

    await expect(service.createSlots('staff-1', { startsAt: [inHours(-1).toISOString()], durationMinutes: 30 })).rejects.toThrow(
      'Choose a time in the future.',
    );
    expect(inserted).toHaveLength(0);
  });

  it('refuses times that overlap each other', async () => {
    const { db } = fakeDb([]);
    const service = new ClinicianService(db);

    const starts = [inHours(24), inHours(24.25)].map((date) => date.toISOString());
    await expect(service.createSlots('staff-1', { startsAt: starts, durationMinutes: 30 })).rejects.toThrow('These times overlap each other.');
  });

  it('refuses the whole set when one overlaps a time already offered', async () => {
    const { db, inserted } = fakeDb([{ startsAt: inHours(25), durationMinutes: 60 }]);
    const service = new ClinicianService(db);

    const starts = [inHours(24), inHours(25.5)].map((date) => date.toISOString());
    await expect(service.createSlots('staff-1', { startsAt: starts, durationMinutes: 30 })).rejects.toThrow(/overlaps a time you already offer/);
    expect(inserted).toHaveLength(0);
  });

  it('allows a time that starts exactly when an existing one ends', async () => {
    const { db, inserted } = fakeDb([{ startsAt: inHours(24), durationMinutes: 30 }]);
    const service = new ClinicianService(db);

    await service.createSlots('staff-1', { startsAt: [inHours(24.5).toISOString()], durationMinutes: 30 });
    expect(inserted).toHaveLength(1);
  });
});
