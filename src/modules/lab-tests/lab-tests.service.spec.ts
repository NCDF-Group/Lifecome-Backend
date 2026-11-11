import { describe, expect, it, vi } from 'vitest';

import type { Database } from '../../db/client';
import type { AuditService } from '../audit/audit.service';
import type { PatientService } from '../patient/patient.service';
import { ReleaseTestResultSchema, UpdateTestOrderSchema } from './dto/lab-tests.dto';
import { LabTestsService } from './lab-tests.service';

/** A fake database: each awaited query takes the next result, in the order the code awaits them */
function fakeDb(results: unknown[][]) {
  const sets: unknown[] = [];
  const chain = (): unknown =>
    new Proxy(
      {},
      {
        get(_target, prop: string) {
          if (prop === 'then') {
            const result = results.shift() ?? [];
            return (resolve: (value: unknown) => void) => resolve(result);
          }
          return (...args: unknown[]) => {
            if (prop === 'set' || prop === 'values') sets.push(args[0]);
            return chain();
          };
        },
      },
    );
  const db: Record<string, unknown> = {
    select: () => chain(),
    insert: () => chain(),
    update: () => chain(),
    transaction: (run: (tx: unknown) => Promise<unknown>) => run(db),
  };
  return { db: db as unknown as Database, sets };
}

const patients = { requireProfile: vi.fn().mockResolvedValue({ id: 'patient-1' }) } as unknown as PatientService;
const audit = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
const order = (status: string) => ({ id: 'order-1', patientId: 'patient-1', status });

describe('a patient viewing a test', () => {
  it('sees no result until it has been released', async () => {
    const { db } = fakeDb([[order('clinical_review')]]);
    const service = new LabTestsService(db, patients, audit);
    expect((await service.getMyOrder('account-1', 'order-1')).result).toBeNull();
  });

  it('sees the reviewed result once it is available', async () => {
    const result = { findings: 'No infection detected', interpretation: 'x', nextStep: 'y', followUpRequired: false, reviewerName: 'Dr A', reviewedAt: new Date(), reviewedByStaffId: 'staff-1' };
    const { db } = fakeDb([[order('results_available')], [result]]);
    const service = new LabTestsService(db, patients, audit);
    const viewed = await service.getMyOrder('account-1', 'order-1');
    expect(viewed.result).toMatchObject({ findings: 'No infection detected', reviewerName: 'Dr A' });
    expect(viewed.result).not.toHaveProperty('reviewedByStaffId');
  });
});

describe('staff moving a test on', () => {
  it('follows the collection, laboratory and review stages in order', async () => {
    const { db, sets } = fakeDb([[order('sample_collected')], [], [{ ...order('laboratory_processing') }]]);
    const service = new LabTestsService(db, patients, audit);
    await service.adminUpdateOrder('staff-1', 'order-1', { status: 'laboratory_processing' });
    expect(sets[0]).toMatchObject({ status: 'laboratory_processing', laboratoryReceivedAt: expect.any(Date) });
  });

  it("can't skip straight to clinical review from the appointment", async () => {
    const { db } = fakeDb([[order('appointment_arranged')], []]);
    const service = new LabTestsService(db, patients, audit);
    await expect(service.adminUpdateOrder('staff-1', 'order-1', { status: 'clinical_review' })).rejects.toMatchObject({ code: 'TEST_STATUS_NOT_ALLOWED' });
  });

  it("can't mark results available without releasing a result", () => {
    expect(UpdateTestOrderSchema.safeParse({ status: 'results_available' }).success).toBe(false);
  });

  it('releases a reviewed result, making it available to the patient', async () => {
    const input = ReleaseTestResultSchema.parse({ findings: 'No infection detected', interpretation: 'Timing affects what a result can exclude', nextStep: 'Repeat if symptoms continue' });
    const { db, sets } = fakeDb([[order('clinical_review')], [], [{ name: 'Dr A Clinician' }], [{ ...order('results_available') }], [{ id: 'result-1' }]]);
    const service = new LabTestsService(db, patients, audit);
    const released = await service.adminReleaseResult('staff-1', 'order-1', input);
    expect(sets[0]).toMatchObject({ status: 'results_available', resultsAvailableAt: expect.any(Date) });
    expect(sets[1]).toMatchObject({ orderId: 'order-1', reviewedByStaffId: 'staff-1', reviewerName: 'Dr A Clinician', followUpRequired: false });
    expect(released).toMatchObject({ status: 'results_available', result: { id: 'result-1' } });
  });

  it("won't release a result before the test reaches clinical review", async () => {
    const { db } = fakeDb([[order('laboratory_processing')], []]);
    const service = new LabTestsService(db, patients, audit);
    await expect(
      service.adminReleaseResult('staff-1', 'order-1', { findings: 'ab', interpretation: 'cd', nextStep: 'ef', followUpRequired: false }),
    ).rejects.toMatchObject({ code: 'TEST_NOT_IN_REVIEW' });
  });
});
