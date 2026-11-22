import { describe, expect, it, vi } from 'vitest';

import type { Database } from '../../db/client';
import type { AuditService } from '../audit/audit.service';
import type { PatientService } from '../patient/patient.service';
import type { ProviderDirectoryService } from '../provider-directory/provider-directory.service';
import { CareTeamService } from './care-team.service';

function setup({ networkStatus = 'active', alreadyAssigned = false } = {}) {
  const record = vi.fn().mockResolvedValue(undefined);
  const chain = (rows: unknown[]) => Object.assign(Promise.resolve(rows), { orderBy: () => Promise.resolve(rows) });
  const db = {
    insert: () => ({
      values: () => ({ onConflictDoNothing: () => ({ returning: () => Promise.resolve(alreadyAssigned ? [] : [{ id: 'assignment-1' }]) }) }),
    }),
    select: () => ({ from: () => ({ innerJoin: () => ({ where: () => chain([]) }) }) }),
  } as unknown as Database;
  const service = new CareTeamService(
    db,
    { adminGetById: () => Promise.resolve({ id: 'patient-1' }) } as unknown as PatientService,
    { getById: () => Promise.resolve({ id: 'provider-1', displayName: 'Dr Ada Obi', networkStatus }) } as unknown as ProviderDirectoryService,
    { record } as unknown as AuditService,
  );
  return { service, record };
}

describe('CareTeamService.assign', () => {
  it('assigns an active practitioner and records who did it', async () => {
    const { service, record } = setup();

    await service.assign('staff-1', 'patient-1', 'provider-1');

    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: 'staff-1', resourceType: 'patient_practitioner', metadata: expect.objectContaining({ event: 'practitioner_assigned' }) }),
    );
  });

  it('refuses a practitioner who is not active in the network', async () => {
    const { service, record } = setup({ networkStatus: 'pending_review' });

    await expect(service.assign('staff-1', 'patient-1', 'provider-1')).rejects.toThrow(/active in the network/);
    expect(record).not.toHaveBeenCalled();
  });

  it('says so when the practitioner is already assigned', async () => {
    const { service } = setup({ alreadyAssigned: true });

    await expect(service.assign('staff-1', 'patient-1', 'provider-1')).rejects.toThrow('Dr Ada Obi is already assigned to this patient.');
  });
});
