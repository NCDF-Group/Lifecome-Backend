import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';

import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { DRIZZLE, type Database } from '../../db/client';
import { patientPractitioners, providers } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { PatientService } from '../patient/patient.service';
import { ProviderDirectoryService } from '../provider-directory/provider-directory.service';

/** A practitioner on a patient's care team, as the operations console shows it. */
export interface AssignedPractitioner {
  providerId: string;
  displayName: string;
  specialty: string;
  networkStatus: string;
  consultationModes: string[];
  assignedAt: Date;
}

/**
 * The practitioners an administrator assigns to look after a patient. Only providers active in the
 * network can be given new patients (blueprint: credentials are verified before assignment).
 */
@Injectable()
export class CareTeamService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly patients: PatientService,
    private readonly providers: ProviderDirectoryService,
    private readonly audit: AuditService,
  ) {}

  async listForPatient(patientId: string): Promise<AssignedPractitioner[]> {
    await this.patients.adminGetById(patientId);
    return this.db
      .select({
        providerId: providers.id,
        displayName: providers.displayName,
        specialty: providers.specialty,
        networkStatus: providers.networkStatus,
        consultationModes: providers.consultationModes,
        assignedAt: patientPractitioners.assignedAt,
      })
      .from(patientPractitioners)
      .innerJoin(providers, eq(patientPractitioners.providerId, providers.id))
      .where(eq(patientPractitioners.patientId, patientId))
      .orderBy(asc(patientPractitioners.assignedAt));
  }

  async assign(staffId: string, patientId: string, providerId: string): Promise<AssignedPractitioner[]> {
    await this.patients.adminGetById(patientId);
    const provider = await this.providers.getById(providerId);
    if (provider.networkStatus !== 'active') {
      throw new AppException(
        'PROVIDER_NOT_ACTIVE',
        'Only practitioners active in the network can be assigned patients.',
        HttpStatus.CONFLICT,
      );
    }
    const [created] = await this.db
      .insert(patientPractitioners)
      .values({ patientId, providerId, assignedByStaffId: staffId })
      .onConflictDoNothing()
      .returning({ id: patientPractitioners.id });
    if (!created) {
      throw new AppException('ALREADY_ASSIGNED', `${provider.displayName} is already assigned to this patient.`, HttpStatus.CONFLICT);
    }
    await this.audit.record({
      actorType: 'staff',
      actorId: staffId,
      action: 'admin_action',
      resourceType: 'patient_practitioner',
      resourceId: created.id,
      metadata: { event: 'practitioner_assigned', patientId, providerId },
    });
    return this.listForPatient(patientId);
  }

  async unassign(staffId: string, patientId: string, providerId: string): Promise<AssignedPractitioner[]> {
    const [removed] = await this.db
      .delete(patientPractitioners)
      .where(and(eq(patientPractitioners.patientId, patientId), eq(patientPractitioners.providerId, providerId)))
      .returning({ id: patientPractitioners.id });
    if (!removed) throw new NotFoundAppException('Practitioner assignment');
    await this.audit.record({
      actorType: 'staff',
      actorId: staffId,
      action: 'admin_action',
      resourceType: 'patient_practitioner',
      resourceId: removed.id,
      metadata: { event: 'practitioner_unassigned', patientId, providerId },
    });
    return this.listForPatient(patientId);
  }
}
