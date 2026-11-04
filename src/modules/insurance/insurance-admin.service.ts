import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, sql, type SQL } from 'drizzle-orm';

import { DRIZZLE, type Database } from '../../db/client';
import { insurancePolicies, patients } from '../../db/schema';
import { paginate } from '../../common/dto/pagination.dto';
import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { AuditService } from '../audit/audit.service';
import type { ListInsurancePoliciesQueryDto, VerifyInsurancePolicyDto } from './dto/insurance.dto';

const patientName = sql<string>`${patients.firstName} || ' ' || ${patients.lastName}`;

/** `/admin/insurance` - the queue of policies patients have linked, waiting to be checked with the insurer. */
@Injectable()
export class InsuranceAdminService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  /** Pending policies first, oldest first. */
  async listPolicies(query: ListInsurancePoliciesQueryDto) {
    const where: SQL | undefined = query.verificationStatus
      ? eq(insurancePolicies.verificationStatus, query.verificationStatus)
      : undefined;
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({ policy: insurancePolicies, patientName, patientDateOfBirth: patients.dateOfBirth })
        .from(insurancePolicies)
        .innerJoin(patients, eq(insurancePolicies.patientId, patients.id))
        .where(where)
        .orderBy(sql`${insurancePolicies.verificationStatus} <> 'verification_pending'`, asc(insurancePolicies.createdAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(insurancePolicies).where(where),
    ]);
    return paginate(
      items.map(({ policy, ...rest }) => ({ ...policy, ...rest })),
      total,
      query.page,
      query.pageSize,
    );
  }

  async getPolicy(id: string) {
    const [row] = await this.db
      .select({ policy: insurancePolicies, patientName, patientDateOfBirth: patients.dateOfBirth })
      .from(insurancePolicies)
      .innerJoin(patients, eq(insurancePolicies.patientId, patients.id))
      .where(eq(insurancePolicies.id, id));
    if (!row) throw new NotFoundAppException('Insurance policy');
    return { ...row.policy, patientName: row.patientName, patientDateOfBirth: row.patientDateOfBirth };
  }

  /** Records the insurer's answer. Only a pending policy can be decided; a patient re-links to start again. */
  async verifyPolicy(staffId: string, id: string, input: VerifyInsurancePolicyDto) {
    const policy = await this.getPolicy(id);
    if (policy.verificationStatus !== 'verification_pending') {
      throw new AppException(
        'POLICY_ALREADY_DECIDED',
        `This policy is already ${policy.verificationStatus}.`,
        HttpStatus.CONFLICT,
      );
    }
    const now = new Date();
    const [updated] = await this.db
      .update(insurancePolicies)
      .set({
        verificationStatus: input.decision,
        verifiedAt: input.decision === 'verified' ? now : null,
        ...(input.coverageDetails && { coverageDetails: input.coverageDetails }),
        ...(input.startDate && { startDate: new Date(`${input.startDate}T00:00:00Z`) }),
        ...(input.renewalDate && { renewalDate: new Date(`${input.renewalDate}T00:00:00Z`) }),
        ...(input.providerContactPhone && { providerContactPhone: input.providerContactPhone }),
        ...(input.providerContactEmail && { providerContactEmail: input.providerContactEmail }),
        updatedAt: now,
      })
      // Conditional on still pending, so two staff can't record different answers
      .where(and(eq(insurancePolicies.id, id), eq(insurancePolicies.verificationStatus, 'verification_pending')))
      .returning();
    if (!updated) {
      throw new AppException('POLICY_ALREADY_DECIDED', 'This policy has already been decided.', HttpStatus.CONFLICT);
    }

    await this.audit.record({
      actorType: 'staff',
      actorId: staffId,
      action: 'payer_decision',
      resourceType: 'insurance_policy',
      resourceId: id,
      metadata: { decision: input.decision },
    });
    return updated;
  }
}
