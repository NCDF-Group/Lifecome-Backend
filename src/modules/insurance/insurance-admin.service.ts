import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, sql, type SQL } from 'drizzle-orm';

import { DRIZZLE, type Database } from '../../db/client';
import { insuranceEnquiries, insurancePolicies, patients } from '../../db/schema';
import { paginate } from '../../common/dto/pagination.dto';
import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { AuditService } from '../audit/audit.service';
import { PatientNotificationsService } from '../patient-notifications/patient-notifications.service';
import { PatientEmailService } from '../patient-preferences/patient-email.service';
import type {
  ListInsuranceEnquiriesQueryDto,
  ListInsurancePoliciesQueryDto,
  UpdateInsuranceEnquiryDto,
  VerifyInsurancePolicyDto,
} from './dto/insurance.dto';

const patientName = sql<string>`${patients.firstName} || ' ' || ${patients.lastName}`;

/** `/admin/insurance` - the queue of policies patients have linked, waiting to be checked with the insurer. */
@Injectable()
export class InsuranceAdminService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly emails: PatientEmailService,
    private readonly notifications: PatientNotificationsService,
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
    const verified = input.decision === 'verified';
    await this.notifications.notify({
      patientId: updated.patientId,
      kind: 'policy',
      category: 'policyUpdates',
      body: verified
        ? `Your ${updated.providerName} policy has been verified with your insurer.`
        : `We couldn't verify your ${updated.providerName} policy. Please check its details, or message insurance support for help.`,
      highlights: [updated.providerName],
      actionLabel: 'View policy',
      actionTarget: 'policy',
      actionRef: updated.id,
    });
    await this.emails.send(updated.patientId, {
      template: 'patient.policy_update',
      data: { providerName: updated.providerName, decision: input.decision, path: `/portal/services/insurance/policies/${updated.id}` },
    });
    return updated;
  }

  // --- Enquiries ---

  async listEnquiries(query: ListInsuranceEnquiriesQueryDto) {
    const where: SQL | undefined = query.status ? eq(insuranceEnquiries.status, query.status) : undefined;
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({ enquiry: insuranceEnquiries, patientName })
        .from(insuranceEnquiries)
        .innerJoin(patients, eq(insuranceEnquiries.patientId, patients.id))
        .where(where)
        .orderBy(sql`${insuranceEnquiries.status} <> 'submitted'`, asc(insuranceEnquiries.createdAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(insuranceEnquiries).where(where),
    ]);
    return paginate(
      items.map(({ enquiry, patientName: name }) => ({ ...enquiry, patientName: name })),
      total,
      query.page,
      query.pageSize,
    );
  }

  /** Records that the team has contacted the patient, or closed the enquiry. A closed enquiry stays closed. */
  async updateEnquiry(staffId: string, id: string, input: UpdateInsuranceEnquiryDto) {
    const [enquiry] = await this.db.select().from(insuranceEnquiries).where(eq(insuranceEnquiries.id, id));
    if (!enquiry) throw new NotFoundAppException('Insurance enquiry');
    if (enquiry.status === 'closed') {
      throw new AppException('ENQUIRY_CLOSED', 'This enquiry is already closed.', HttpStatus.CONFLICT);
    }
    const [updated] = await this.db
      .update(insuranceEnquiries)
      .set({ status: input.status, updatedAt: new Date() })
      .where(eq(insuranceEnquiries.id, id))
      .returning();
    await this.audit.record({
      actorType: 'staff',
      actorId: staffId,
      action: 'admin_action',
      resourceType: 'insurance_enquiry',
      resourceId: id,
      metadata: { status: input.status },
    });
    return updated;
  }
}
