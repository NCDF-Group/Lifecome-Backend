import { describe, expect, it, vi } from 'vitest';

import type { Database } from '../../db/client';
import type { PatientService } from '../patient/patient.service';
import { CareService } from './care.service';
import { CareAssessmentRequestSchema, CreateCareProposalSchema, UpdateCareAssessmentRequestSchema } from './dto/care.dto';

const REQUEST_ID = '5b1d2c3e-1111-4a2b-9c3d-000000000001';
const baseRequest = {
  id: REQUEST_ID,
  patientId: 'patient-1',
  status: 'assessment_scheduled',
  scheduledAssessmentAt: null as Date | null,
  arrangements: [] as { status: string }[],
};

/** A fake database that records what was written, returning `returned` from every write */
function fakeDb(returned: unknown[] = [{ id: 'row-1' }]) {
  const writes: { kind: string; values: unknown }[] = [];
  const chain = (kind: string) => ({
    values: (values: unknown) => {
      writes.push({ kind, values });
      return { returning: () => Promise.resolve(returned) };
    },
    set: (values: unknown) => {
      writes.push({ kind, values });
      return { where: () => Object.assign(Promise.resolve(), { returning: () => Promise.resolve(returned) }) };
    },
  });
  const db = {
    insert: () => chain('insert'),
    update: () => chain('update'),
    transaction: (run: (tx: unknown) => Promise<unknown>) => run(db),
  };
  return { db: db as unknown as Database, writes };
}

const patients = {} as PatientService;

describe('care request form fields', () => {
  const valid = { postcode: 'SW1A 1AA', supportRequested: ['Personal care'] };

  it('keeps the schedule preferences and tidies the contact number', () => {
    const parsed = CareAssessmentRequestSchema.parse({
      ...valid,
      preferredDays: 'mon_wed_fri',
      preferredTime: 'morning',
      startWindow: 'two_weeks',
      contactNumber: '07700 900123',
      contactConsent: true,
    });
    expect(parsed).toMatchObject({ preferredDays: 'mon_wed_fri', contactNumber: '07700900123', contactConsent: true });
  });

  it('still accepts a request without them, from older clients', () => {
    expect(CareAssessmentRequestSchema.parse(valid).contactConsent).toBe(false);
  });

  it('rejects a number that is not a UK phone number', () => {
    expect(CareAssessmentRequestSchema.safeParse({ ...valid, contactNumber: '12345' }).success).toBe(false);
  });

  it('rejects a staff update with nothing in it', () => {
    expect(UpdateCareAssessmentRequestSchema.safeParse({}).success).toBe(false);
  });

  it('rejects a proposal with no visits', () => {
    const proposal = { serviceType: 'Personal care', visitsPerWeek: 0, visitDurationMinutes: 120, hourlyRatePence: 3000 };
    expect(CreateCareProposalSchema.safeParse(proposal).success).toBe(false);
  });
});

describe('CareService care proposals', () => {
  it('works out the weekly total and describes the package', async () => {
    const { db, writes } = fakeDb();
    const service = new CareService(db, patients);
    vi.spyOn(service, 'adminGetAssessmentRequest').mockResolvedValue(baseRequest as never);

    await service.adminCreateProposal(REQUEST_ID, {
      serviceType: 'Personal care',
      visitsPerWeek: 3,
      visitDurationMinutes: 120,
      hourlyRatePence: 3000,
      proposedStartDate: '2026-11-24',
    });

    expect(writes[0]).toMatchObject({
      kind: 'insert',
      values: {
        requestId: REQUEST_ID,
        status: 'review_pending',
        weeklyTotalPence: 18000,
        scheduleDescription: '3 visits per week, 2 hours each',
        chargesDescription: '£30.00 per hour, £180.00 per week',
      },
    });
    // Drafting the proposal completes the assessment
    expect(writes[1]).toMatchObject({ kind: 'update', values: { status: 'completed' } });
  });

  it('refuses a second proposal while one is waiting for the patient', async () => {
    const { db } = fakeDb();
    const service = new CareService(db, patients);
    vi.spyOn(service, 'adminGetAssessmentRequest').mockResolvedValue({
      ...baseRequest,
      arrangements: [{ status: 'review_pending' }],
    } as never);

    await expect(
      service.adminCreateProposal(REQUEST_ID, { serviceType: 'Personal care', visitsPerWeek: 1, visitDurationMinutes: 60, hourlyRatePence: 2000 }),
    ).rejects.toMatchObject({ code: 'PROPOSAL_EXISTS' });
  });

  it('schedules the assessment when staff book a time', async () => {
    const { db, writes } = fakeDb();
    const service = new CareService(db, patients);
    vi.spyOn(service, 'adminGetAssessmentRequest').mockResolvedValue({ ...baseRequest, status: 'submitted' } as never);

    await service.adminUpdateAssessmentRequest(REQUEST_ID, {
      scheduledAssessmentAt: '2026-11-12T11:00:00Z',
      coordinatorName: 'Sam Morgan',
      assessmentFormat: 'telephone',
    });

    expect(writes[0].values).toMatchObject({
      status: 'assessment_scheduled',
      coordinatorName: 'Sam Morgan',
      assessmentFormat: 'telephone',
    });
  });

  it('lets the patient accept a proposal waiting for them, and nothing else', async () => {
    const { db, writes } = fakeDb([{ id: 'arr-1', status: 'active' }]);
    const service = new CareService(db, patients);
    const getArrangement = vi.spyOn(service, 'getArrangement');

    getArrangement.mockResolvedValueOnce({ id: 'arr-1', status: 'review_pending' } as never);
    await expect(service.acceptArrangement('account-1', 'arr-1')).resolves.toMatchObject({ status: 'active' });
    expect(writes[0].values).toMatchObject({ status: 'active', acceptedAt: expect.any(Date) });

    getArrangement.mockResolvedValueOnce({ id: 'arr-1', status: 'active' } as never);
    await expect(service.acceptArrangement('account-1', 'arr-1')).rejects.toMatchObject({ code: 'ARRANGEMENT_NOT_PENDING' });
  });
});

describe('care plan schedule', () => {
  const proposal = { serviceType: 'Help at home', visitsPerWeek: 3, visitDurationMinutes: 120, hourlyRatePence: 3000 };

  it('keeps visit days in week order and accepts a 24-hour start time', () => {
    const parsed = CreateCareProposalSchema.parse({ ...proposal, visitDays: ['friday', 'monday', 'wednesday'], visitStartTime: '09:00' });
    expect(parsed.visitDays).toEqual(['monday', 'wednesday', 'friday']);
    expect(parsed.visitStartTime).toBe('09:00');
  });

  it('rejects a repeated day or a time that is not 24-hour', () => {
    expect(CreateCareProposalSchema.safeParse({ ...proposal, visitDays: ['monday', 'monday'] }).success).toBe(false);
    expect(CreateCareProposalSchema.safeParse({ ...proposal, visitStartTime: '9am' }).success).toBe(false);
    expect(CreateCareProposalSchema.safeParse({ ...proposal, visitStartTime: '24:00' }).success).toBe(false);
  });

  it('stores the schedule on the proposed arrangement', async () => {
    const { db, writes } = fakeDb();
    const service = new CareService(db, patients);
    vi.spyOn(service, 'adminGetAssessmentRequest').mockResolvedValue(baseRequest as never);

    await service.adminCreateProposal(REQUEST_ID, { ...proposal, visitDays: ['monday', 'wednesday', 'friday'], visitStartTime: '09:00' });

    expect(writes[0].values).toMatchObject({ visitDays: ['monday', 'wednesday', 'friday'], visitStartTime: '09:00' });
  });
});
