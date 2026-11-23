import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, sql, type SQL } from 'drizzle-orm';

import { DRIZZLE, type Database } from '../../db/client';
import { careArrangements, careUrgentReports, careVisits, patients, userAccounts } from '../../db/schema';
import { paginate } from '../../common/dto/pagination.dto';
import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { assertTransition, type TransitionMap } from '../../common/errors/assert-transition';
import { AuditService } from '../audit/audit.service';
import { PatientNotificationsService, notificationWhen } from '../patient-notifications/patient-notifications.service';
import type {
  CreateCareVisitDto,
  ListCareArrangementsQueryDto,
  ListCareUrgentReportsQueryDto,
  ListCareVisitsQueryDto,
  UpdateCareArrangementDto,
  UpdateCareUrgentReportDto,
  UpdateCareVisitDto,
} from './dto/care.dto';

type Arrangement = typeof careArrangements.$inferSelect;
type Visit = typeof careVisits.$inferSelect;

const patientName = sql<string>`${patients.firstName} || ' ' || ${patients.lastName}`;

/** Staff moves only: a proposal becomes `active` when the patient accepts it, never from here. */
export const ARRANGEMENT_TRANSITIONS: TransitionMap = {
  review_pending: ['cancelled'],
  active: ['paused', 'completed', 'cancelled'],
  paused: ['active', 'completed', 'cancelled'],
};

export const VISIT_TRANSITIONS: TransitionMap = {
  scheduled: ['in_progress', 'completed', 'cancelled', 'missed'],
  in_progress: ['completed', 'cancelled'],
};

export const URGENT_REPORT_TRANSITIONS: TransitionMap = {
  reported: ['in_investigation', 'resolved'],
  in_investigation: ['resolved'],
};

const CLOSED_VISIT_STATUSES = ['completed', 'cancelled', 'missed'];

/**
 * `/admin/care` beyond the request queue: the arrangements a coordinator runs, the visits booked under
 * them, and the urgent reports patients send about those visits. Every change is written to the audit log.
 */
@Injectable()
export class CareOperationsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly notifications: PatientNotificationsService,
  ) {}

  // ---- Arrangements --------------------------------------------------------------------------

  async listArrangements(query: ListCareArrangementsQueryDto) {
    const where: SQL | undefined = query.status ? eq(careArrangements.status, query.status) : undefined;
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({ arrangement: careArrangements, patientName })
        .from(careArrangements)
        .innerJoin(patients, eq(careArrangements.patientId, patients.id))
        .where(where)
        .orderBy(desc(careArrangements.createdAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(careArrangements).where(where),
    ]);
    return paginate(
      items.map(({ arrangement, patientName: name }) => ({ ...arrangement, patientName: name })),
      total,
      query.page,
      query.pageSize,
    );
  }

  async getArrangement(id: string): Promise<Arrangement & { patientName: string; visits: Visit[] }> {
    const [row] = await this.db
      .select({ arrangement: careArrangements, patientName })
      .from(careArrangements)
      .innerJoin(patients, eq(careArrangements.patientId, patients.id))
      .where(eq(careArrangements.id, id));
    if (!row) throw new NotFoundAppException('Care arrangement');
    const visits = await this.db
      .select()
      .from(careVisits)
      .where(eq(careVisits.arrangementId, id))
      .orderBy(asc(careVisits.scheduledStartsAt));
    return { ...row.arrangement, patientName: row.patientName, visits };
  }

  async updateArrangement(staffId: string, id: string, input: UpdateCareArrangementDto): Promise<Arrangement> {
    const arrangement = await this.getArrangement(id);
    if (input.status) {
      if (arrangement.status === 'review_pending' && input.status === 'active') {
        throw new AppException(
          'PATIENT_ACCEPTANCE_REQUIRED',
          'The patient makes a proposal active by accepting it in the app.',
          HttpStatus.CONFLICT,
        );
      }
      assertTransition(ARRANGEMENT_TRANSITIONS, arrangement.status, input.status, 'ARRANGEMENT_STATUS_NOT_ALLOWED');
    }
    const [updated] = await this.db
      .update(careArrangements)
      .set({
        ...(input.status && { status: input.status }),
        ...(input.reviewDate && { reviewDate: new Date(`${input.reviewDate}T00:00:00Z`) }),
        ...(input.careTeamContact && { careTeamContact: input.careTeamContact }),
        ...(input.visitDays && { visitDays: input.visitDays }),
        ...(input.visitStartTime && { visitStartTime: input.visitStartTime }),
        updatedAt: new Date(),
      })
      .where(eq(careArrangements.id, id))
      .returning();
    await this.recordChange(staffId, 'care_arrangement', id, input);
    return updated;
  }

  // ---- Visits --------------------------------------------------------------------------------

  async createVisit(staffId: string, arrangementId: string, input: CreateCareVisitDto): Promise<Visit> {
    const arrangement = await this.getArrangement(arrangementId);
    if (arrangement.status !== 'active') {
      throw new AppException('ARRANGEMENT_NOT_ACTIVE', 'Visits can only be booked under an active arrangement.', HttpStatus.CONFLICT);
    }
    const startsAt = new Date(input.scheduledStartsAt);
    if (startsAt.getTime() <= Date.now()) {
      throw new AppException('VISIT_IN_PAST', 'The visit must start in the future.');
    }
    const [visit] = await this.db
      .insert(careVisits)
      .values({
        arrangementId,
        patientId: arrangement.patientId,
        careWorkerName: input.careWorkerName,
        serviceType: arrangement.serviceType,
        scheduledStartsAt: startsAt,
        durationMinutes: input.durationMinutes ?? arrangement.visitDurationMinutes ?? 60,
        address: input.address,
        postcode: input.postcode,
        urgentContactPhone: input.urgentContactPhone,
        notes: input.notes ?? null,
      })
      .returning();
    await this.recordChange(staffId, 'care_visit', visit.id, { event: 'created', arrangementId });
    await this.notifyVisit(visit, 'booked');
    return visit;
  }

  async listVisits(query: ListCareVisitsQueryDto) {
    const conditions: SQL[] = [];
    if (query.status) conditions.push(eq(careVisits.status, query.status));
    if (query.arrangementId) conditions.push(eq(careVisits.arrangementId, query.arrangementId));
    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({ visit: careVisits, patientName })
        .from(careVisits)
        .innerJoin(patients, eq(careVisits.patientId, patients.id))
        .where(where)
        .orderBy(asc(careVisits.scheduledStartsAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(careVisits).where(where),
    ]);
    return paginate(
      items.map(({ visit, patientName: name }) => ({ ...visit, patientName: name })),
      total,
      query.page,
      query.pageSize,
    );
  }

  async updateVisit(staffId: string, id: string, input: UpdateCareVisitDto): Promise<Visit> {
    const [visit] = await this.db.select().from(careVisits).where(eq(careVisits.id, id));
    if (!visit) throw new NotFoundAppException('Care visit');
    if (input.status) {
      assertTransition(VISIT_TRANSITIONS, visit.status, input.status, 'VISIT_STATUS_NOT_ALLOWED');
    } else if (CLOSED_VISIT_STATUSES.includes(visit.status)) {
      throw new AppException('VISIT_CLOSED', `This visit is already ${visit.status}.`, HttpStatus.CONFLICT);
    }
    const [updated] = await this.db
      .update(careVisits)
      .set({
        ...(input.status && { status: input.status }),
        ...(input.careWorkerName && { careWorkerName: input.careWorkerName }),
        ...(input.scheduledStartsAt && { scheduledStartsAt: new Date(input.scheduledStartsAt) }),
        ...(input.durationMinutes && { durationMinutes: input.durationMinutes }),
        ...(input.notes !== undefined && { notes: input.notes }),
        updatedAt: new Date(),
      })
      .where(eq(careVisits.id, id))
      .returning();
    await this.recordChange(staffId, 'care_visit', id, input);

    if (input.status === 'cancelled') await this.notifyVisit(visit, 'cancelled');
    else if (updated.status === 'scheduled') {
      if (updated.scheduledStartsAt.getTime() !== visit.scheduledStartsAt.getTime()) await this.notifyVisit(updated, 'moved');
      else if (updated.careWorkerName !== visit.careWorkerName) await this.notifyVisit(updated, 'new_carer');
    }
    return updated;
  }

  // ---- Urgent reports ------------------------------------------------------------------------

  /** Open reports come first, oldest first, so nothing waiting is buried under newer ones. */
  async listUrgentReports(query: ListCareUrgentReportsQueryDto) {
    const where: SQL | undefined = query.status ? eq(careUrgentReports.status, query.status) : undefined;
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({ report: careUrgentReports, patientName })
        .from(careUrgentReports)
        .innerJoin(patients, eq(careUrgentReports.patientId, patients.id))
        .where(where)
        .orderBy(sql`${careUrgentReports.status} = 'resolved'`, asc(careUrgentReports.createdAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(careUrgentReports).where(where),
    ]);
    return paginate(
      items.map(({ report, patientName: name }) => ({ ...report, patientName: name })),
      total,
      query.page,
      query.pageSize,
    );
  }

  /** One report with what staff need to act on it: who sent it, how to reach them, and the visit. */
  async getUrgentReport(staffId: string, id: string) {
    const [row] = await this.db
      .select({
        report: careUrgentReports,
        patientName,
        patientPhone: userAccounts.phoneNumber,
        patientEmail: userAccounts.email,
      })
      .from(careUrgentReports)
      .innerJoin(patients, eq(careUrgentReports.patientId, patients.id))
      .innerJoin(userAccounts, eq(patients.userAccountId, userAccounts.id))
      .where(eq(careUrgentReports.id, id));
    if (!row) throw new NotFoundAppException('Urgent report');
    const [visit] = row.report.visitId
      ? await this.db.select().from(careVisits).where(eq(careVisits.id, row.report.visitId))
      : [];

    await this.audit.record({
      actorType: 'staff',
      actorId: staffId,
      action: 'record_viewed',
      resourceType: 'care_urgent_report',
      resourceId: id,
    });

    return {
      ...row.report,
      patientName: row.patientName,
      patientPhone: row.patientPhone,
      patientEmail: row.patientEmail,
      visit: visit ?? null,
    };
  }

  async updateUrgentReport(staffId: string, id: string, input: UpdateCareUrgentReportDto) {
    const [report] = await this.db.select().from(careUrgentReports).where(eq(careUrgentReports.id, id));
    if (!report) throw new NotFoundAppException('Urgent report');
    assertTransition(URGENT_REPORT_TRANSITIONS, report.status, input.status, 'REPORT_STATUS_NOT_ALLOWED');
    // Conditional on the status read above, so two staff can't both move the same report
    const [updated] = await this.db
      .update(careUrgentReports)
      .set({ status: input.status })
      .where(and(eq(careUrgentReports.id, id), eq(careUrgentReports.status, report.status)))
      .returning();
    if (!updated) {
      throw new AppException('REPORT_CHANGED', 'Someone else updated this report. Reload it and try again.', HttpStatus.CONFLICT);
    }
    await this.recordChange(staffId, 'care_urgent_report', id, input);
    return updated;
  }

  /** Tells the patient, in their notifications, about a change to a visit they're expecting. */
  private async notifyVisit(visit: Visit, change: 'booked' | 'moved' | 'new_carer' | 'cancelled'): Promise<void> {
    const { day, when } = notificationWhen(visit.scheduledStartsAt);
    const carer = visit.careWorkerName;
    const body = {
      booked: `A care visit with ${carer} is booked for ${when}.`,
      moved: `Your care visit with ${carer} has moved to ${when}.`,
      new_carer: `Your care visit on ${when} will now be with ${carer}.`,
      cancelled: `Your care visit on ${when} has been cancelled.`,
    }[change];
    await this.notifications.notify({
      patientId: visit.patientId,
      kind: 'booking',
      body,
      highlights: change === 'cancelled' ? [day] : [carer, day],
      actionLabel: 'View visits',
      actionTarget: 'care_visits',
    });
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
