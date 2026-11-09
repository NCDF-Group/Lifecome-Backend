import { describe, expect, it, vi } from 'vitest';

import type { Database } from '../../db/client';
import type { PatientService } from '../patient/patient.service';
import { CreateInsuranceEnquirySchema, LinkInsurancePolicySchema } from './dto/insurance.dto';
import { InsuranceService } from './insurance.service';

/** A fake database that records inserted values and returns them as the new row */
function fakeDb() {
  const inserts: Record<string, unknown>[] = [];
  const db = {
    insert: () => ({
      values: (values: Record<string, unknown>) => {
        inserts.push(values);
        return { returning: () => Promise.resolve([{ id: 'row-1', ...values }]) };
      },
    }),
  };
  return { db: db as unknown as Database, inserts };
}

const patients = { requireProfile: vi.fn().mockResolvedValue({ id: 'patient-1' }) } as unknown as PatientService;

describe('InsuranceService', () => {
  const service = new InsuranceService({} as Database, patients);

  it('returns insurance overview with 4 intentions and legal disclosures', async () => {
    const overview = await service.getOverview();
    expect(overview.title).toBe('Insurance');
    expect(overview.intentions).toHaveLength(4);

    const intentionIds = overview.intentions.map((i) => i.id);
    expect(intentionIds).toContain('explore-cover');
    expect(intentionIds).toContain('my-policies');
    expect(intentionIds).toContain('check-cover');
    expect(intentionIds).toContain('claims-support');

    expect(overview.disclosures.fundingSeparation).toContain('distinct from private insurance policies');
  });

  it('lists insurers to link a policy from, without contact numbers of its own', () => {
    const providers = service.listProviders();
    expect(providers.map((p) => p.name)).toEqual(expect.arrayContaining(['Bupa UK', 'AXA Health', 'Aviva Health']));
    expect(providers.every((p) => !('helpline' in p))).toBe(true);
  });

  it('sends claims to the insurer rather than listing invented contacts', () => {
    const support = service.getClaimsSupport();
    expect(JSON.stringify(support)).not.toMatch(/\+44|@lifecome/);
  });
});

describe('linking a policy', () => {
  const valid = { providerName: 'Bupa UK', policyNumber: 'BUP-123456', policyHolderName: 'Alex Taylor', verificationConsent: true };

  it('needs the patient to agree to the check with the insurer', () => {
    expect(LinkInsurancePolicySchema.safeParse({ ...valid, verificationConsent: false }).success).toBe(false);
    expect(LinkInsurancePolicySchema.safeParse(valid).success).toBe(true);
  });

  it('rejects a date of birth in the future', () => {
    expect(LinkInsurancePolicySchema.safeParse({ ...valid, dateOfBirth: '2999-01-01' }).success).toBe(false);
  });

  it('stores the policy as pending, with no cover terms or dates until it is verified', async () => {
    const { db, inserts } = fakeDb();
    const service = new InsuranceService(db, patients);
    await service.linkPolicy('account-1', LinkInsurancePolicySchema.parse({ ...valid, dateOfBirth: '1984-04-16' }));

    expect(inserts[0]).toMatchObject({ verificationStatus: 'verification_pending', policyholderDateOfBirth: '1984-04-16' });
    expect(inserts[0].verificationConsentAt).toBeInstanceOf(Date);
    expect(inserts[0]).not.toHaveProperty('coverageDetails');
    expect(inserts[0]).not.toHaveProperty('startDate');
  });
});

describe('insurance enquiries', () => {
  const valid = {
    interest: 'health_insurance',
    forWhom: 'myself',
    name: 'Alex Taylor',
    email: 'alex.taylor@example.com',
    phone: '07700 900123',
    consentToShare: true,
  };

  it('tidies the phone number and needs consent to share', () => {
    expect(CreateInsuranceEnquirySchema.parse(valid).phone).toBe('07700900123');
    expect(CreateInsuranceEnquirySchema.safeParse({ ...valid, consentToShare: false }).success).toBe(false);
    expect(CreateInsuranceEnquirySchema.safeParse({ ...valid, phone: '123' }).success).toBe(false);
  });

  it('saves the enquiry for the insurance team with a reference', async () => {
    const { db, inserts } = fakeDb();
    const service = new InsuranceService(db, patients);
    const enquiry = await service.createEnquiry('account-1', CreateInsuranceEnquirySchema.parse(valid));

    expect(enquiry.reference).toMatch(/^INS-ENQ-/);
    expect(inserts[0]).toMatchObject({ patientId: 'patient-1', interest: 'health_insurance', status: 'submitted', contactPhone: '07700900123' });
    expect(inserts[0].consentAt).toBeInstanceOf(Date);
  });
});
