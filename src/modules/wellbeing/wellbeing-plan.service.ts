import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import { paginate, type PaginatedResult } from '../../common/dto/pagination.dto';
import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { DRIZZLE, type Database } from '../../db/client';
import { patients, wellbeingCheckIns, wellbeingPlans, wellbeingPlanSteps } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { PatientService } from '../patient/patient.service';
import type {
  CreateWellbeingCheckInDto,
  ListWellbeingCheckInsQueryDto,
  ReviewWellbeingCheckInDto,
  SaveWellbeingPlanDto,
  UpdateWellbeingPlanStepDto,
} from './dto/wellbeing.dto';

const REFLECT_STEP_KEY = 'reflect';

const DEFAULT_PLAN_STEPS = [
  { key: 'habit', title: 'Choose one manageable daily habit', description: 'Pick a habit that feels realistic for you.' },
  { key: REFLECT_STEP_KEY, title: 'Reflect on my week', description: 'Notice what went well and what was challenging.' },
  { key: 'discuss', title: 'Discuss progress next session', description: "Share what you've learned and decide on your next steps." },
];

/** What a patient sees of their own check-in: whether it was read, never who read it or their note. */
const PATIENT_CHECK_IN_COLUMNS = {
  id: wellbeingCheckIns.id,
  rating: wellbeingCheckIns.rating,
  wentWell: wellbeingCheckIns.wentWell,
  helpWith: wellbeingCheckIns.helpWith,
  reviewedAt: wellbeingCheckIns.reviewedAt,
  createdAt: wellbeingCheckIns.createdAt,
};

const MY_CHECK_IN_LIMIT = 50;

const patientName = sql<string>`${patients.firstName} || ' ' || ${patients.lastName}`;

export interface WellbeingCheckInQueueItem {
  id: string;
  patientId: string;
  patientName: string;
  rating: number;
  helpRequested: boolean;
  reviewedAt: Date | null;
  createdAt: Date;
}

@Injectable()
export class WellbeingPlanService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly patients: PatientService,
    private readonly audit: AuditService,
  ) {}

  async getMyPlan(accountId: string) {
    const patient = await this.patients.getByUserAccountId(accountId);
    if (!patient) return { plan: null, latestCheckIn: null };

    const [plan] = await this.db.select().from(wellbeingPlans).where(eq(wellbeingPlans.patientId, patient.id));
    const steps = plan
      ? await this.db
          .select()
          .from(wellbeingPlanSteps)
          .where(eq(wellbeingPlanSteps.planId, plan.id))
          .orderBy(asc(wellbeingPlanSteps.position))
      : [];
    const [latestCheckIn] = await this.db
      .select(PATIENT_CHECK_IN_COLUMNS)
      .from(wellbeingCheckIns)
      .where(eq(wellbeingCheckIns.patientId, patient.id))
      .orderBy(desc(wellbeingCheckIns.createdAt))
      .limit(1);

    return {
      plan: plan
        ? {
            id: plan.id,
            goal: plan.goal,
            steps: steps.map(({ id, key, title, description, completedAt }) => ({ id, key, title, description, completedAt })),
            stepsCompleted: steps.filter((step) => step.completedAt).length,
            stepsTotal: steps.length,
          }
        : null,
      latestCheckIn: latestCheckIn ?? null,
    };
  }

  /** Creates the plan with its default steps on first save; afterwards only the goal changes. */
  async savePlan(accountId: string, input: SaveWellbeingPlanDto) {
    const patient = await this.patients.requireProfile(accountId);

    await this.db.transaction(async (tx) => {
      const [plan] = await tx
        .insert(wellbeingPlans)
        .values({ patientId: patient.id, goal: input.goal })
        .onConflictDoUpdate({ target: wellbeingPlans.patientId, set: { goal: input.goal, updatedAt: new Date() } })
        .returning({ id: wellbeingPlans.id });

      await tx
        .insert(wellbeingPlanSteps)
        .values(DEFAULT_PLAN_STEPS.map((step, index) => ({ ...step, planId: plan.id, position: index + 1 })))
        .onConflictDoNothing();
    });

    return this.getMyPlan(accountId);
  }

  async updateStep(accountId: string, stepId: string, input: UpdateWellbeingPlanStepDto) {
    const patient = await this.patients.requireProfile(accountId);

    // Joined to the plan so a patient can only ever reach a step of their own
    const [step] = await this.db
      .select({ id: wellbeingPlanSteps.id })
      .from(wellbeingPlanSteps)
      .innerJoin(wellbeingPlans, eq(wellbeingPlanSteps.planId, wellbeingPlans.id))
      .where(and(eq(wellbeingPlanSteps.id, stepId), eq(wellbeingPlans.patientId, patient.id)));
    if (!step) throw new NotFoundAppException('Plan step');

    await this.db
      .update(wellbeingPlanSteps)
      .set({ completedAt: input.completed ? new Date() : null })
      .where(eq(wellbeingPlanSteps.id, stepId));

    return this.getMyPlan(accountId);
  }

  /** Saving a check-in is what completes the plan's "Reflect on my week" step. */
  async submitCheckIn(accountId: string, input: CreateWellbeingCheckInDto) {
    const patient = await this.patients.requireProfile(accountId);

    return this.db.transaction(async (tx) => {
      const [checkIn] = await tx
        .insert(wellbeingCheckIns)
        .values({
          patientId: patient.id,
          rating: input.rating,
          wentWell: input.wentWell || null,
          helpWith: input.helpWith || null,
        })
        .returning(PATIENT_CHECK_IN_COLUMNS);

      await tx
        .update(wellbeingPlanSteps)
        .set({ completedAt: new Date() })
        .where(
          and(
            eq(wellbeingPlanSteps.key, REFLECT_STEP_KEY),
            isNull(wellbeingPlanSteps.completedAt),
            inArray(
              wellbeingPlanSteps.planId,
              tx.select({ id: wellbeingPlans.id }).from(wellbeingPlans).where(eq(wellbeingPlans.patientId, patient.id)),
            ),
          ),
        );

      return checkIn;
    });
  }

  async listMyCheckIns(accountId: string) {
    const patient = await this.patients.getByUserAccountId(accountId);
    if (!patient) return [];
    return this.db
      .select(PATIENT_CHECK_IN_COLUMNS)
      .from(wellbeingCheckIns)
      .where(eq(wellbeingCheckIns.patientId, patient.id))
      .orderBy(desc(wellbeingCheckIns.createdAt))
      .limit(MY_CHECK_IN_LIMIT);
  }

  /**
   * The review queue. Deliberately leaves the answers out, so working through the list never
   * exposes them: they're only returned by `adminGetCheckIn`, which records who read them. Pending
   * check-ins come lowest rating first, so anyone who said they need support is seen soonest.
   */
  async adminListCheckIns(query: ListWellbeingCheckInsQueryDto): Promise<PaginatedResult<WellbeingCheckInQueueItem>> {
    const isPending = query.status === 'pending';
    const where = isPending ? isNull(wellbeingCheckIns.reviewedAt) : isNotNull(wellbeingCheckIns.reviewedAt);

    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: wellbeingCheckIns.id,
          patientId: wellbeingCheckIns.patientId,
          patientName,
          rating: wellbeingCheckIns.rating,
          helpRequested: sql<boolean>`${wellbeingCheckIns.helpWith} is not null`,
          reviewedAt: wellbeingCheckIns.reviewedAt,
          createdAt: wellbeingCheckIns.createdAt,
        })
        .from(wellbeingCheckIns)
        .innerJoin(patients, eq(wellbeingCheckIns.patientId, patients.id))
        .where(where)
        .orderBy(
          ...(isPending ? [asc(wellbeingCheckIns.rating), asc(wellbeingCheckIns.createdAt)] : [desc(wellbeingCheckIns.reviewedAt)]),
        )
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(wellbeingCheckIns).where(where),
    ]);

    return paginate(items, total, query.page, query.pageSize);
  }

  /** Every read of a patient's answers is audited, and the audit runs first so none go unrecorded. */
  async adminGetCheckIn(staffId: string, id: string) {
    const [checkIn] = await this.db
      .select({
        id: wellbeingCheckIns.id,
        patientId: wellbeingCheckIns.patientId,
        patientName,
        rating: wellbeingCheckIns.rating,
        wentWell: wellbeingCheckIns.wentWell,
        helpWith: wellbeingCheckIns.helpWith,
        reviewedAt: wellbeingCheckIns.reviewedAt,
        reviewedByStaffId: wellbeingCheckIns.reviewedByStaffId,
        reviewNote: wellbeingCheckIns.reviewNote,
        createdAt: wellbeingCheckIns.createdAt,
      })
      .from(wellbeingCheckIns)
      .innerJoin(patients, eq(wellbeingCheckIns.patientId, patients.id))
      .where(eq(wellbeingCheckIns.id, id));
    if (!checkIn) throw new NotFoundAppException('Check-in');

    await this.audit.record({
      actorType: 'staff',
      actorId: staffId,
      action: 'record_viewed',
      resourceType: 'wellbeing_check_in',
      resourceId: id,
    });

    return checkIn;
  }

  async adminReviewCheckIn(staffId: string, id: string, input: ReviewWellbeingCheckInDto) {
    // Conditional on still being pending, so two staff can't both mark the same one reviewed
    const [reviewed] = await this.db
      .update(wellbeingCheckIns)
      .set({ reviewedAt: new Date(), reviewedByStaffId: staffId, reviewNote: input.note || null })
      .where(and(eq(wellbeingCheckIns.id, id), isNull(wellbeingCheckIns.reviewedAt)))
      .returning({ id: wellbeingCheckIns.id, reviewedAt: wellbeingCheckIns.reviewedAt });

    if (!reviewed) {
      const [existing] = await this.db
        .select({ id: wellbeingCheckIns.id })
        .from(wellbeingCheckIns)
        .where(eq(wellbeingCheckIns.id, id));
      if (!existing) throw new NotFoundAppException('Check-in');
      throw new AppException('CHECK_IN_ALREADY_REVIEWED', 'This check-in has already been reviewed.', HttpStatus.CONFLICT);
    }

    await this.audit.record({
      actorType: 'staff',
      actorId: staffId,
      action: 'admin_action',
      resourceType: 'wellbeing_check_in',
      resourceId: id,
      metadata: { event: 'reviewed' },
    });

    return reviewed;
  }
}
