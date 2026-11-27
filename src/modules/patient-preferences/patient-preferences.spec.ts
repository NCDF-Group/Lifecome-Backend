import { describe, expect, it, vi } from 'vitest';

import { PatchMyPreferencesSchema } from './dto/patient-preferences.dto';
import { EMAIL_CATEGORY, PATIENT_EMAIL_TEMPLATES, renderPatientEmail } from './patient-email.templates';
import type { PatientNotificationsService } from '../patient-notifications/patient-notifications.service';
import type { PatientEmailService } from './patient-email.service';
import { RemindersService } from './reminders.service';

const APP = 'https://www.lifecomelive.com';

describe('patient emails', () => {
  it('every template answers to a Stay informed switch', () => {
    expect(PATIENT_EMAIL_TEMPLATES.map((template) => EMAIL_CATEGORY[template]).sort()).toEqual(
      ['appointmentReminders', 'orderUpdates', 'policyUpdates', 'teamMessages'].sort(),
    );
  });

  it('a reminder gives the UK time and links into the app, with no clinical detail', () => {
    const { subject, html } = renderPatientEmail(
      { template: 'patient.appointment_reminder', data: { kind: 'health_check', startsAt: '2026-11-20T10:30:00.000Z', path: '/portal/services/tests/my-tests/t-1' } },
      APP,
    );
    expect(subject).toContain('health check appointment');
    expect(html).toContain('10:30');
    expect(html).toContain(`${APP}/portal/services/tests/my-tests/t-1`);
    expect(html).not.toMatch(/sexual|blood|urine|diabetes/i);
  });

  it("doesn't put the team's message in the email", () => {
    const { html } = renderPatientEmail({ template: 'patient.team_message', data: { path: '/portal/messages/m-1' } }, APP);
    expect(html).toContain('only shown in your account');
  });

  it('escapes text that came from users', () => {
    const { html } = renderPatientEmail(
      { template: 'patient.policy_update', data: { providerName: '<script>x</script>', decision: 'verified', path: '/portal/services/insurance/policies/p-1' } },
      APP,
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('mentions the refund only when one was made', () => {
    const refunded = renderPatientEmail({ template: 'patient.order_update', data: { orderNumber: 'LC-1', status: 'cancelled', refunded: true, path: '/x' } }, APP);
    const notRefunded = renderPatientEmail({ template: 'patient.order_update', data: { orderNumber: 'LC-1', status: 'cancelled', refunded: false, path: '/x' } }, APP);
    expect(refunded.html).toContain('refunded');
    expect(notRefunded.html).not.toContain('refunded');
  });
});

describe('preference changes', () => {
  it('accepts any of the switches and nothing else', () => {
    expect(PatchMyPreferencesSchema.safeParse({ orderUpdates: false }).success).toBe(true);
    expect(PatchMyPreferencesSchema.safeParse({}).success).toBe(false);
    expect(PatchMyPreferencesSchema.safeParse({ marketing: true }).success).toBe(false);
    expect(PatchMyPreferencesSchema.safeParse({ teamMessages: 'no' }).success).toBe(false);
  });
});

/** A db whose selects resolve to the given rows in order, and whose reminder claims succeed once per key. */
function fakeDb(selects: unknown[][]) {
  const claimed = new Set<string>();
  const thenable = (value: unknown) => ({ then: (resolve: (v: unknown) => void) => resolve(value) });
  const selectChain = (): Record<string, unknown> => {
    const rows = selects.shift() ?? [];
    const chain: Record<string, unknown> = {};
    for (const method of ['from', 'innerJoin']) chain[method] = () => chain;
    chain.where = () => thenable(rows);
    return chain;
  };
  return {
    select: () => selectChain(),
    insert: () => ({
      values: (row: { eventKey: string }) => ({
        onConflictDoNothing: () => ({
          returning: () => {
            if (claimed.has(row.eventKey)) return thenable([]);
            claimed.add(row.eventKey);
            return thenable([{ key: row.eventKey }]);
          },
        }),
      }),
    }),
  };
}

describe('visit reminders', () => {
  const startsAt = new Date('2026-11-20T10:00:00.000Z');
  const now = new Date('2026-11-19T12:00:00.000Z');
  const rows = () => [
    [{ id: 'a-1', patientId: 'p-1', serviceCategory: 'wellbeing', startsAt }],
    [{ id: 'v-1', patientId: 'p-1', startsAt }],
    [
      { id: 't-1', patientId: 'p-2', startsAt, notificationPreference: 'email' },
      { id: 't-2', patientId: 'p-2', startsAt, notificationPreference: 'in_app' },
    ],
  ];
  const logger = { error: vi.fn(), info: vi.fn() };

  it('reminds each visit once, in-app and by email, with the right page', async () => {
    const send = vi.fn<PatientEmailService['send']>().mockResolvedValue(undefined);
    const notify = vi.fn<PatientNotificationsService['notify']>().mockResolvedValue(undefined);
    const db = fakeDb([...rows(), ...rows()]);
    const service = new RemindersService(
      db as never,
      {} as never,
      { send } as unknown as PatientEmailService,
      { notify } as unknown as PatientNotificationsService,
      logger as never,
    );

    expect(await service.sweep(now)).toBe(4);
    const emailed = send.mock.calls.map(([, email]) => (email.template === 'patient.appointment_reminder' ? [email.data.kind, email.data.path] : null));
    expect(emailed).toEqual([
      ['wellbeing_session', '/portal/services/wellbeing/sessions/a-1'],
      ['care_visit', '/portal/services/care/visits/v-1'],
      // t-2 chose in-app only, so it isn't emailed
      ['health_check', '/portal/services/tests/my-tests/t-1'],
    ]);
    expect(notify.mock.calls.map(([input]) => [input.kind, input.category, input.actionTarget, input.actionRef])).toEqual([
      ['reminder', 'appointmentReminders', 'wellbeing_session', 'a-1'],
      ['reminder', 'appointmentReminders', 'care_visits', null],
      ['reminder', 'appointmentReminders', 'test', 't-1'],
      ['reminder', 'appointmentReminders', 'test', 't-2'],
    ]);
    // The reminder never names the test
    expect(notify.mock.calls[3][0].body).toBe('Reminder: your health check appointment is on Friday 20 November at 10:00.');

    // The next sweep sees the same visits but has already reminded them
    expect(await service.sweep(now)).toBe(0);
    expect(send).toHaveBeenCalledTimes(3);
    expect(notify).toHaveBeenCalledTimes(4);
  });
});
