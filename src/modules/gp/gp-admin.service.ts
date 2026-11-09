import { Inject, Injectable } from '@nestjs/common';
import { asc, count, eq, sql, type SQL } from 'drizzle-orm';

import { DRIZZLE, type Database } from '../../db/client';
import { menopauseAssessments, operatingClinics, patients, providers } from '../../db/schema';
import { paginate } from '../../common/dto/pagination.dto';
import { NotFoundAppException } from '../../common/errors/app-exception';
import { assertTransition, type TransitionMap } from '../../common/errors/assert-transition';
import { AuditService } from '../audit/audit.service';
import type {
  CreateClinicDto,
  ListMenopauseAssessmentsQueryDto,
  ReviewMenopauseAssessmentDto,
  UpdateClinicDto,
} from './dto/gp.dto';

const patientName = sql<string>`${patients.firstName} || ' ' || ${patients.lastName}`;

export const MENOPAUSE_TRANSITIONS: TransitionMap = {
  submitted: ['under_clinician_review', 'reviewed'],
  under_clinician_review: ['reviewed'],
};

/** `/admin/gp` - the clinics patients book in person, and the menopause assessment review queue. */
@Injectable()
export class GpAdminService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  // ---- Clinics -------------------------------------------------------------------------------

  /** Every clinic, inactive ones included - patients only ever see the active ones. */
  listClinics() {
    return this.db.select().from(operatingClinics).orderBy(asc(operatingClinics.name));
  }

  async createClinic(staffId: string, input: CreateClinicDto) {
    const [clinic] = await this.db.insert(operatingClinics).values(input).returning();
    await this.recordChange(staffId, 'operating_clinic', clinic.id, { event: 'created' });
    return clinic;
  }

  async updateClinic(staffId: string, id: string, input: UpdateClinicDto) {
    const [updated] = await this.db.update(operatingClinics).set(input).where(eq(operatingClinics.id, id)).returning();
    if (!updated) throw new NotFoundAppException('Operating clinic');
    await this.recordChange(staffId, 'operating_clinic', id, input);
    return updated;
  }

  // ---- Menopause assessments -----------------------------------------------------------------

  /** The list leaves the answers out; they're only returned by `getAssessment`, which records the read. */
  async listAssessments(query: ListMenopauseAssessmentsQueryDto) {
    const where: SQL | undefined = query.status ? eq(menopauseAssessments.status, query.status) : undefined;
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: menopauseAssessments.id,
          patientId: menopauseAssessments.patientId,
          patientName,
          status: menopauseAssessments.status,
          reviewedByProviderId: menopauseAssessments.reviewedByProviderId,
          createdAt: menopauseAssessments.createdAt,
          updatedAt: menopauseAssessments.updatedAt,
        })
        .from(menopauseAssessments)
        .innerJoin(patients, eq(menopauseAssessments.patientId, patients.id))
        .where(where)
        // Waiting the longest comes first
        .orderBy(sql`${menopauseAssessments.status} = 'reviewed'`, asc(menopauseAssessments.createdAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(menopauseAssessments).where(where),
    ]);
    return paginate(items, total, query.page, query.pageSize);
  }

  async getAssessment(staffId: string, id: string) {
    const [row] = await this.db
      .select({ assessment: menopauseAssessments, patientName, patientDateOfBirth: patients.dateOfBirth })
      .from(menopauseAssessments)
      .innerJoin(patients, eq(menopauseAssessments.patientId, patients.id))
      .where(eq(menopauseAssessments.id, id));
    if (!row) throw new NotFoundAppException('Menopause assessment');

    await this.audit.record({
      actorType: 'staff',
      actorId: staffId,
      action: 'record_viewed',
      resourceType: 'menopause_assessment',
      resourceId: id,
    });

    return { ...row.assessment, patientName: row.patientName, patientDateOfBirth: row.patientDateOfBirth };
  }

  async reviewAssessment(staffId: string, id: string, input: ReviewMenopauseAssessmentDto) {
    const [assessment] = await this.db.select().from(menopauseAssessments).where(eq(menopauseAssessments.id, id));
    if (!assessment) throw new NotFoundAppException('Menopause assessment');
    assertTransition(MENOPAUSE_TRANSITIONS, assessment.status, input.status, 'ASSESSMENT_STATUS_NOT_ALLOWED');
    if (input.reviewedByProviderId) {
      const [provider] = await this.db.select({ id: providers.id }).from(providers).where(eq(providers.id, input.reviewedByProviderId));
      if (!provider) throw new NotFoundAppException('Provider');
    }

    const [updated] = await this.db
      .update(menopauseAssessments)
      .set({
        status: input.status,
        ...(input.clinicianFeedback && { clinicianFeedback: input.clinicianFeedback }),
        ...(input.reviewedByProviderId && { reviewedByProviderId: input.reviewedByProviderId }),
        updatedAt: new Date(),
      })
      .where(eq(menopauseAssessments.id, id))
      .returning();
    await this.recordChange(staffId, 'menopause_assessment', id, { status: input.status });
    return updated;
  }

  private recordChange(staffId: string, resourceType: string, resourceId: string, change: object): Promise<void> {
    return this.audit.record({
      actorType: 'staff',
      actorId: staffId,
      action: 'admin_action',
      resourceType,
      resourceId,
      metadata: { ...change },
    });
  }
}
