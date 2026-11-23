import { describe, expect, it, vi } from 'vitest';

import { assertTransition } from '../common/errors/assert-transition';
import type { Database } from '../db/client';
import type { AuditService } from './audit/audit.service';
import { ARRANGEMENT_TRANSITIONS, CareOperationsService, URGENT_REPORT_TRANSITIONS } from './care/care-operations.service';
import { CreateCareVisitSchema } from './care/dto/care.dto';
import { ReviewMenopauseAssessmentSchema } from './gp/dto/gp.dto';
import { VerifyInsurancePolicySchema } from './insurance/dto/insurance.dto';
import { InsuranceAdminService } from './insurance/insurance-admin.service';
import type { PayerAdapterRegistry } from './payer/adapters/payer-adapter.registry';
import { CreatePayerSchema } from './payer/dto/payer.dto';
import { PayerAdminService } from './payer/payer-admin.service';
import type { PatientEmailService } from './patient-preferences/patient-email.service';
import { ORDER_TRANSITIONS } from './shop/shop-admin.service';

const db = {} as Database;
const audit = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;
const emails = { send: vi.fn().mockResolvedValue(undefined) } as unknown as PatientEmailService;

/** Asserts that `run` rejects with an AppException carrying `code`. */
async function expectCode(run: () => Promise<unknown>, code: string) {
  await expect(run()).rejects.toMatchObject({ code });
}

describe('status transitions', () => {
  it('allows the moves in the map and staying put, and refuses the rest', () => {
    expect(() => assertTransition(ORDER_TRANSITIONS, 'processing', 'dispatched', 'X')).not.toThrow();
    expect(() => assertTransition(ORDER_TRANSITIONS, 'processing', 'processing', 'X')).not.toThrow();
    expect(() => assertTransition(ORDER_TRANSITIONS, 'dispatched', 'cancelled', 'X')).toThrow();
  });

  it('treats delivered orders and resolved reports as final', () => {
    expect(() => assertTransition(ORDER_TRANSITIONS, 'delivered', 'processing', 'X')).toThrow();
    expect(() => assertTransition(URGENT_REPORT_TRANSITIONS, 'resolved', 'in_investigation', 'X')).toThrow();
  });

  it('never lets staff make a proposal active', () => {
    expect(ARRANGEMENT_TRANSITIONS.review_pending).not.toContain('active');
  });
});

describe('CareOperationsService', () => {
  const service = new CareOperationsService(db, audit, { notify: vi.fn().mockResolvedValue(undefined) } as never);
  const arrangement = (status: string) =>
    vi.spyOn(service, 'getArrangement').mockResolvedValue({ id: 'a-1', status, patientId: 'p-1' } as never);

  it('leaves activating a proposal to the patient', async () => {
    arrangement('review_pending');
    await expectCode(() => service.updateArrangement('s-1', 'a-1', { status: 'active' }), 'PATIENT_ACCEPTANCE_REQUIRED');
  });

  it('only books visits under an active arrangement', async () => {
    arrangement('paused');
    const visit = CreateCareVisitSchema.parse({
      careWorkerName: 'Amira Shah',
      scheduledStartsAt: '2030-01-06T09:00:00Z',
      address: '1 High Street, London',
      postcode: 'SW1A 1AA',
      urgentContactPhone: '+44 20 0000 0000',
    });
    await expectCode(() => service.createVisit('s-1', 'a-1', visit), 'ARRANGEMENT_NOT_ACTIVE');
  });

  it('requires an urgent contact on every visit', () => {
    const result = CreateCareVisitSchema.safeParse({
      careWorkerName: 'Amira Shah',
      scheduledStartsAt: '2030-01-06T09:00:00Z',
      address: '1 High Street, London',
      postcode: 'SW1A 1AA',
    });
    expect(result.success).toBe(false);
  });
});

describe('PayerAdminService', () => {
  const registry = { has: (code: string) => code === 'FAKE_HMO' } as unknown as PayerAdapterRegistry;
  const service = new PayerAdminService(db, registry, audit);

  it('refuses to put a payer live before its integration is connected', async () => {
    vi.spyOn(service, 'get').mockResolvedValue({ id: 'p-1', code: 'NEW_HMO', coveragePlans: [] } as never);
    await expectCode(() => service.update('s-1', 'p-1', { isLive: true }), 'PAYER_ADAPTER_NOT_CONFIGURED');
  });

  it('only accepts payer codes in capitals, digits and underscores', () => {
    const base = { name: 'LifeCome HMO', integrationMode: 'realtime_api' as const };
    expect(CreatePayerSchema.safeParse({ ...base, code: 'LIFECOME_HMO' }).success).toBe(true);
    expect(CreatePayerSchema.safeParse({ ...base, code: 'lifecome hmo' }).success).toBe(false);
  });
});

describe('InsuranceAdminService', () => {
  const service = new InsuranceAdminService(db, audit, emails, { notify: vi.fn().mockResolvedValue(undefined) } as never);

  it('refuses to decide a policy twice', async () => {
    vi.spyOn(service, 'getPolicy').mockResolvedValue({ id: 'pol-1', verificationStatus: 'verified' } as never);
    await expectCode(
      () => service.verifyPolicy('s-1', 'pol-1', { decision: 'rejected' }),
      'POLICY_ALREADY_DECIDED',
    );
  });

  it('needs the confirmed cover to verify, but not to reject', () => {
    expect(VerifyInsurancePolicySchema.safeParse({ decision: 'verified' }).success).toBe(false);
    expect(VerifyInsurancePolicySchema.safeParse({ decision: 'rejected' }).success).toBe(true);
  });
});

describe('menopause assessment review', () => {
  it('needs clinician feedback to mark an assessment reviewed', () => {
    expect(ReviewMenopauseAssessmentSchema.safeParse({ status: 'reviewed' }).success).toBe(false);
    expect(ReviewMenopauseAssessmentSchema.safeParse({ status: 'under_clinician_review' }).success).toBe(true);
  });
});
