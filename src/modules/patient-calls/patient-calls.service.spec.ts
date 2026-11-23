import { describe, expect, it, vi } from 'vitest';

import type { Database } from '../../db/client';
import type { AuditService } from '../audit/audit.service';
import type { DailyCallProvider } from '../consultation/daily-call.provider';
import type { PatientNotificationsService } from '../patient-notifications/patient-notifications.service';
import type { PatientService } from '../patient/patient.service';
import { callLength, PatientCallsService, RING_SECONDS, type PatientCallRow } from './patient-calls.service';

interface FakeState {
  row: PatientCallRow;
  /** When set, the next update finds the call already moved on to this row (a lost race). */
  movedBySomeoneElse?: PatientCallRow;
}

/**
 * Just enough of the Drizzle builder for one call row: every select reads it, every update writes
 * it. Conditions aren't evaluated; the tests pick rows the service would have matched.
 */
function fakeDb(state: FakeState): Database {
  const rows = () => Object.assign(Promise.resolve([state.row]), { orderBy: () => rows(), limit: () => rows() });
  return {
    select: () => ({ from: () => ({ where: () => rows() }) }),
    update: () => ({
      set: (patch: Partial<PatientCallRow>) => ({
        where: () => ({
          returning: () => {
            if (state.movedBySomeoneElse) {
              state.row = state.movedBySomeoneElse;
              state.movedBySomeoneElse = undefined;
              return Promise.resolve([]);
            }
            state.row = { ...state.row, ...patch };
            return Promise.resolve([state.row]);
          },
        }),
      }),
    }),
  } as unknown as Database;
}

const patient = { id: 'patient-1', firstName: 'Ada', lastName: 'Obi' };
const credentials = { roomUrl: 'https://example.daily.co/lc-call-1', token: 'token', expiresAt: new Date().toISOString() };

function ringingCall(secondsAgo = 5): PatientCallRow {
  return {
    id: 'call-1',
    patientId: patient.id,
    staffAccountId: 'staff-1',
    callerName: 'Sam Carter',
    roomName: 'lc-call-1',
    status: 'ringing',
    createdAt: new Date(Date.now() - secondsAgo * 1000),
    answeredAt: null,
    endedAt: null,
  };
}

function setup(state: FakeState) {
  const notify = vi.fn().mockResolvedValue(undefined);
  const issueJoinCredentials = vi.fn().mockResolvedValue(credentials);
  const service = new PatientCallsService(
    fakeDb(state),
    { getByUserAccountId: () => Promise.resolve(patient), requireProfile: () => Promise.resolve(patient) } as unknown as PatientService,
    { notify } as unknown as PatientNotificationsService,
    { record: vi.fn() } as unknown as AuditService,
    { issueJoinCredentials } as unknown as DailyCallProvider,
  );
  return { service, notify, issueJoinCredentials };
}

describe('PatientCallsService', () => {
  it('answers a ringing call and lets the patient into the room by name', async () => {
    const state: FakeState = { row: ringingCall() };
    const { service, issueJoinCredentials } = setup(state);

    const result = await service.answer('account-1', 'call-1');

    expect(result.call.status).toBe('connected');
    expect(result.call.answeredAt).toBeInstanceOf(Date);
    expect(result.credentials).toBe(credentials);
    expect(issueJoinCredentials).toHaveBeenCalledWith('lc-call-1', 'patient-1', 'Ada Obi');
  });

  it('marks a call nobody answered as missed and tells the patient', async () => {
    const state: FakeState = { row: ringingCall(RING_SECONDS + 1) };
    const { service, notify } = setup(state);

    const call = await service.getForStaff('staff-1', 'call-1');

    expect(call.status).toBe('missed');
    expect(call.endedAt).toBeInstanceOf(Date);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ patientId: 'patient-1', kind: 'call', highlights: ['Sam Carter'] }));
  });

  it('refuses to answer a call that has stopped ringing', async () => {
    const state: FakeState = { row: ringingCall(RING_SECONDS + 1) };
    const { service, issueJoinCredentials } = setup(state);

    await expect(service.answer('account-1', 'call-1')).rejects.toThrow('This call has ended.');
    expect(issueJoinCredentials).not.toHaveBeenCalled();
  });

  it('refuses the answer when the caller hung up at the same moment', async () => {
    const state: FakeState = { row: ringingCall() };
    state.movedBySomeoneElse = { ...state.row, status: 'cancelled', endedAt: new Date() };
    const { service } = setup(state);

    await expect(service.answer('account-1', 'call-1')).rejects.toThrow('This call has ended.');
  });

  it('cancels a ringing call when the caller hangs up, and ends one under way', async () => {
    const ringing = setup({ row: ringingCall() });
    expect((await ringing.service.endForStaff('staff-1', 'call-1')).status).toBe('cancelled');
    // The patient never answered, so it shows in their notifications as a missed call
    expect(ringing.notify).toHaveBeenCalledWith(expect.objectContaining({ patientId: 'patient-1', kind: 'call' }));

    const connected = setup({ row: { ...ringingCall(), status: 'connected', answeredAt: new Date() } });
    expect((await connected.service.endForStaff('staff-1', 'call-1')).status).toBe('ended');
    expect(connected.notify).toHaveBeenCalledTimes(1);
    expect(connected.notify.mock.calls[0][0].body).not.toMatch(/missed/);
  });

  it('logs an ended call with its duration, whichever side hung up', async () => {
    const answeredAt = new Date(Date.now() - 12 * 60_000 - 5_000);
    const expected = expect.objectContaining({
      patientId: 'patient-1',
      kind: 'call',
      highlights: ['Sam Carter', '12 minutes'],
      body: 'Video call with Sam Carter at LifeCome Health ended. Duration: 12 minutes.',
    });

    const byPatient = setup({ row: { ...ringingCall(), status: 'connected', answeredAt } });
    expect((await byPatient.service.endForPatient('account-1', 'call-1')).status).toBe('ended');
    expect(byPatient.notify).toHaveBeenCalledWith(expected);

    const byStaff = setup({ row: { ...ringingCall(), status: 'connected', answeredAt } });
    expect((await byStaff.service.endForStaff('staff-1', 'call-1')).status).toBe('ended');
    expect(byStaff.notify).toHaveBeenCalledWith(expected);
  });

  it('sends no ended notification when someone else already ended the call', async () => {
    const state: FakeState = { row: { ...ringingCall(), status: 'connected', answeredAt: new Date() } };
    state.movedBySomeoneElse = { ...state.row, status: 'ended', endedAt: new Date() };
    const { service, notify } = setup(state);

    expect((await service.endForPatient('account-1', 'call-1')).status).toBe('ended');
    expect(notify).not.toHaveBeenCalled();
  });

  it('leaves a finished call as it was', async () => {
    const state: FakeState = { row: { ...ringingCall(), status: 'declined', endedAt: new Date() } };
    const { service } = setup(state);

    expect((await service.endForPatient('account-1', 'call-1')).status).toBe('declined');
  });
});

describe('callLength', () => {
  const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1) + minutes * 60_000);
  it.each([
    [0.5, 'under a minute'],
    [1, '1 minute'],
    [12, '12 minutes'],
    [60, '1 hour'],
    [65, '1 hour 5 minutes'],
    [121, '2 hours 1 minute'],
  ])('words %s minutes as "%s"', (minutes, expected) => {
    expect(callLength(at(0), at(minutes))).toBe(expected);
  });
});
