import { describe, expect, it, vi } from 'vitest';

import type { Database } from '../../db/client';
import type { AuditService } from '../../modules/audit/audit.service';
import { AuthorisationService } from '../../modules/authorisation/authorisation.service';
import { ConsentService } from '../../modules/consent/consent.service';
import { EligibilityService } from '../../modules/eligibility/eligibility.service';
import type { PayerAdapterRegistry } from '../../modules/payer/adapters/payer-adapter.registry';
import { PatientController } from '../../modules/patient/patient.controller';
import type { PatientService } from '../../modules/patient/patient.service';
import type { PatientAccountToken } from './patient-auth.guard';

/**
 * A patient must never reach another patient's records by guessing an ID. Each case here gives the
 * service an ID that isn't the caller's (the database finds nothing for that patient) and expects
 * "not found", with no call out to the health plan.
 */

/** Every query finds nothing, as the database does when the record belongs to someone else. */
function emptyDb(): Database {
  const nothing = () => Object.assign(Promise.resolve([]), { limit: () => Promise.resolve([]) });
  const query = { where: nothing, innerJoin: () => query };
  return {
    select: () => ({ from: () => query }),
    update: () => ({ set: () => ({ where: () => ({ returning: () => Promise.resolve([]) }) }) }),
  } as unknown as Database;
}

const registry = () => {
  const adapter = { checkEligibility: vi.fn(), requestAuthorisation: vi.fn(), getAuthorisationStatus: vi.fn() };
  return { adapter, registry: { get: () => adapter } as unknown as PayerAdapterRegistry };
};
const audit = { record: vi.fn() } as unknown as AuditService;

describe('patients reach only their own records', () => {
  it('refuses an eligibility check against someone else’s membership', async () => {
    const { adapter, registry: payers } = registry();
    const service = new EligibilityService(emptyDb(), payers, audit);

    await expect(service.check('patient-1', 'membership-of-someone-else', 'gp-consultation')).rejects.toThrow('Membership was not found.');
    expect(adapter.checkEligibility).not.toHaveBeenCalled();
  });

  it('refuses an authorisation request built on someone else’s eligibility check', async () => {
    const { adapter, registry: payers } = registry();
    const service = new AuthorisationService(emptyDb(), payers, audit);

    const input = { eligibilityCheckId: 'check-1', clinicalServiceCode: 'gp-consultation', providerId: 'provider-1', appointmentId: 'appointment-1' };
    await expect(service.request('patient-1', input)).rejects.toThrow('Eligibility check was not found.');
    expect(adapter.requestAuthorisation).not.toHaveBeenCalled();
  });

  it('refuses to show someone else’s authorisation', async () => {
    const { adapter, registry: payers } = registry();
    const service = new AuthorisationService(emptyDb(), payers, audit);

    await expect(service.refreshStatus('patient-1', 'authorisation-of-someone-else')).rejects.toThrow('Authorisation was not found.');
    expect(adapter.getAuthorisationStatus).not.toHaveBeenCalled();
  });

  it('refuses to revoke someone else’s consent', async () => {
    const service = new ConsentService(emptyDb());

    await expect(service.revoke('consent-of-someone-else', 'patient-1')).rejects.toThrow('Consent record was not found.');
  });

  it('refuses to read or change someone else’s profile', async () => {
    const update = vi.fn();
    const patients = {
      getById: () => Promise.resolve({ id: 'patient-2', userAccountId: 'account-2', firstName: 'Ada' }),
      update,
    } as unknown as PatientService;
    const controller = new PatientController(patients);
    const caller: PatientAccountToken = { sub: 'account-1', email: 'one@example.com', sid: 'session-1' };

    await expect(controller.get(caller, 'patient-2')).rejects.toThrow('Patient was not found.');
    await expect(controller.update(caller, 'patient-2', { firstName: 'Changed' })).rejects.toThrow('Patient was not found.');
    expect(update).not.toHaveBeenCalled();
  });

  it('still lets a patient read their own profile', async () => {
    const own = { id: 'patient-1', userAccountId: 'account-1', firstName: 'Sam' };
    const controller = new PatientController({ getById: () => Promise.resolve(own) } as unknown as PatientService);

    await expect(controller.get({ sub: 'account-1', email: 'one@example.com', sid: 'session-1' }, 'patient-1')).resolves.toBe(own);
  });
});
