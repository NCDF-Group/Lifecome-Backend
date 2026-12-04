import { describe, expect, it, vi } from 'vitest';

import type { Database } from '../../db/client';
import type { PatientService } from '../patient/patient.service';
import { VisitsService } from './visits.service';

/** Each awaited query resolves to the next entry of `results` */
function fakeDb(results: unknown[][]) {
  const chain = (): unknown =>
    new Proxy(
      {},
      {
        get(_target, prop: string) {
          if (prop === 'then') {
            const result = results.shift() ?? [];
            return (resolve: (value: unknown) => void) => resolve(result);
          }
          return () => chain();
        },
      },
    );
  return chain() as Database;
}

const patients = { getByUserAccountId: vi.fn().mockResolvedValue({ id: 'patient-1' }) } as unknown as PatientService;
const tomorrow = new Date(Date.now() + 86_400_000);
const lastWeek = new Date(Date.now() - 7 * 86_400_000);

describe('health checks in the patient\'s appointments', () => {
  it('lists each check with its name, time and place', async () => {
    const service = new VisitsService(
      fakeDb([[{ id: 't-1', checkType: 'general_health', status: 'appointment_arranged', appointmentAt: tomorrow, location: 'LifeCome Manchester' }]]),
      patients,
    );
    const { visits, counts } = await service.listVisits('account-1', { service: 'health_check', timeframe: 'all' });
    expect(visits).toEqual([
      expect.objectContaining({
        id: 't-1',
        service: 'health_check',
        title: 'General Health Check',
        scheduledStartsAt: tomorrow,
        deliveryChannel: 'clinic',
        status: 'confirmed',
        locationDetails: { address: 'LifeCome Manchester' },
      }),
    ]);
    expect(counts.healthCheck).toBe(1);
  });

  it('counts a check as done once the sample is collected, and keeps cancelled ones cancelled', async () => {
    const service = new VisitsService(
      fakeDb([
        [
          { id: 't-1', checkType: 'sexual_health', status: 'laboratory_processing', appointmentAt: lastWeek, location: null },
          { id: 't-2', checkType: 'blood_urine', status: 'cancelled', appointmentAt: tomorrow, location: null },
        ],
      ]),
      patients,
    );
    const { visits } = await service.listVisits('account-1', { service: 'health_check', timeframe: 'all' });
    expect(visits.map((visit) => [visit.id, visit.status])).toEqual([
      ['t-2', 'cancelled'],
      ['t-1', 'completed'],
    ]);
  });
});
