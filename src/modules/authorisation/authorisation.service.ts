import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';

import { DRIZZLE, type Database } from '../../db/client';
import { appointments, authorisations, eligibilityChecks, memberships, payers } from '../../db/schema';
import { NotFoundAppException } from '../../common/errors/app-exception';
import { AuditService } from '../audit/audit.service';
import { PayerAdapterRegistry } from '../payer/adapters/payer-adapter.registry';
import type { RequestAuthorisationDto } from './dto/authorisation.dto';

export type Authorisation = typeof authorisations.$inferSelect;

/**
 * Pre-authorisation requests and their status (blueprint §4.1 — its own state machine, separate
 * from eligibility: a service can be "covered, pre-authorisation required" and the authorisation
 * itself then moves pending → approved/declined/expired independently).
 */
@Injectable()
export class AuthorisationService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly registry: PayerAdapterRegistry,
    private readonly audit: AuditService,
  ) {}

  /**
   * Asks the patient's health plan to authorise a visit. The eligibility check (through its
   * membership) and the appointment must both be the patient's own; anyone else's look missing.
   */
  async request(patientId: string, input: RequestAuthorisationDto): Promise<Authorisation> {
    const [owned] = await this.db
      .select({ eligibilityCheck: eligibilityChecks, membership: memberships })
      .from(eligibilityChecks)
      .innerJoin(memberships, eq(eligibilityChecks.membershipId, memberships.id))
      .where(and(eq(eligibilityChecks.id, input.eligibilityCheckId), eq(memberships.patientId, patientId)));
    if (!owned) throw new NotFoundAppException('Eligibility check');
    const { membership } = owned;

    const [appointment] = await this.db
      .select({ id: appointments.id })
      .from(appointments)
      .where(and(eq(appointments.id, input.appointmentId), eq(appointments.patientId, patientId)));
    if (!appointment) throw new NotFoundAppException('Appointment');

    const [payer] = await this.db.select().from(payers).where(eq(payers.id, membership.payerId));
    if (!payer) throw new NotFoundAppException('Payer');

    const adapter = this.registry.get(payer.code);
    const result = await adapter.requestAuthorisation({
      payerCode: payer.code,
      memberId: membership.memberId,
      clinicalServiceCode: input.clinicalServiceCode,
      providerId: input.providerId,
      appointmentId: input.appointmentId,
    });

    const [authorisation] = await this.db
      .insert(authorisations)
      .values({
        eligibilityCheckId: input.eligibilityCheckId,
        payerId: payer.id,
        status: result.status,
        payerReference: result.payerReference,
        infoRequested: result.infoRequested,
        decidedAt: result.status === 'pending' ? null : new Date(),
      })
      .returning();

    await this.audit.record({
      actorType: 'patient',
      actorId: membership.patientId,
      action: 'payer_decision',
      resourceType: 'authorisation',
      resourceId: authorisation.id,
      metadata: { status: result.status },
    });

    return authorisation;
  }

  /** Re-polls the payer for one of this patient's pending authorisations and saves any change. */
  async refreshStatus(patientId: string, authorisationId: string): Promise<Authorisation> {
    const [owned] = await this.db
      .select({ authorisation: authorisations })
      .from(authorisations)
      .innerJoin(eligibilityChecks, eq(authorisations.eligibilityCheckId, eligibilityChecks.id))
      .innerJoin(memberships, eq(eligibilityChecks.membershipId, memberships.id))
      .where(and(eq(authorisations.id, authorisationId), eq(memberships.patientId, patientId)));
    if (!owned) throw new NotFoundAppException('Authorisation');
    const { authorisation } = owned;
    if (authorisation.status !== 'pending' || !authorisation.payerReference) {
      return authorisation;
    }

    const [payer] = await this.db.select().from(payers).where(eq(payers.id, authorisation.payerId));
    const adapter = this.registry.get(payer.code);
    const result = await adapter.getAuthorisationStatus(authorisation.payerReference);

    const [updated] = await this.db
      .update(authorisations)
      .set({ status: result.status, decidedAt: result.status === 'pending' ? null : new Date() })
      .where(eq(authorisations.id, authorisationId))
      .returning();

    return updated;
  }
}
