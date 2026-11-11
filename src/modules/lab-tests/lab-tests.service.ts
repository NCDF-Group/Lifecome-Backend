import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, sql, type SQL } from 'drizzle-orm';
import { customAlphabet } from 'nanoid';

import { paginate } from '../../common/dto/pagination.dto';
import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { assertTransition, type TransitionMap } from '../../common/errors/assert-transition';
import { DRIZZLE, type Database } from '../../db/client';
import { patients, staffAccounts, testOrders, testResults } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { PatientService } from '../patient/patient.service';
import type { CreateTestOrderDto, ListTestOrdersQueryDto, ReleaseTestResultDto, UpdateTestOrderDto } from './dto/lab-tests.dto';

const nanoidRef = customAlphabet('0123456789ABCDEFGHJKLMNPQRSTUVWXYZ', 6);
const patientName = sql<string>`${patients.firstName} || ' ' || ${patients.lastName}`;

type TestOrder = typeof testOrders.$inferSelect;
type TestResult = typeof testResults.$inferSelect;

/**
 * How a test moves through "My tests & results". A test reaches `results_available` only when a
 * reviewed result is released, so a patient never sees a result nobody has reviewed.
 */
export const TEST_TRANSITIONS: TransitionMap = {
  appointment_arranged: ['sample_collected', 'cancelled'],
  sample_collected: ['laboratory_processing', 'repeat_sample_needed', 'cancelled'],
  laboratory_processing: ['clinical_review', 'repeat_sample_needed'],
  clinical_review: ['repeat_sample_needed'],
  repeat_sample_needed: ['appointment_arranged', 'cancelled'],
};

/** A result as the patient sees it */
const toPatientResult = (result: TestResult | undefined) =>
  result
    ? {
        findings: result.findings,
        interpretation: result.interpretation,
        nextStep: result.nextStep,
        followUpRequired: result.followUpRequired,
        reviewerName: result.reviewerName,
        reviewedAt: result.reviewedAt,
      }
    : null;

@Injectable()
export class LabTestsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly patients: PatientService,
    private readonly audit: AuditService,
  ) {}

  // --- Patient ---

  async listMyOrders(accountId: string) {
    const patient = await this.patients.getByUserAccountId(accountId);
    if (!patient) return [];
    return this.db.select().from(testOrders).where(eq(testOrders.patientId, patient.id)).orderBy(desc(testOrders.createdAt));
  }

  /** The order, and its result once it has been released */
  async getMyOrder(accountId: string, id: string) {
    const patient = await this.patients.requireProfile(accountId);
    const [order] = await this.db
      .select()
      .from(testOrders)
      .where(and(eq(testOrders.id, id), eq(testOrders.patientId, patient.id)));
    if (!order) throw new NotFoundAppException('Test');
    if (order.status !== 'results_available') return { ...order, result: null };
    const [result] = await this.db.select().from(testResults).where(eq(testResults.orderId, order.id));
    return { ...order, result: toPatientResult(result) };
  }

  // --- Staff ---

  private record(staffId: string, resourceId: string, metadata: Record<string, unknown>) {
    return this.audit.record({ actorType: 'staff', actorId: staffId, action: 'admin_action', resourceType: 'test_order', resourceId, metadata });
  }

  async adminListOrders(query: ListTestOrdersQueryDto) {
    const conditions: SQL[] = [];
    if (query.status) conditions.push(eq(testOrders.status, query.status));
    if (query.checkType) conditions.push(eq(testOrders.checkType, query.checkType));
    if (query.patientId) conditions.push(eq(testOrders.patientId, query.patientId));
    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const [items, [{ total }]] = await Promise.all([
      this.db
        .select({ order: testOrders, patientName })
        .from(testOrders)
        .innerJoin(patients, eq(testOrders.patientId, patients.id))
        .where(where)
        .orderBy(desc(testOrders.updatedAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(testOrders).where(where),
    ]);
    return paginate(
      items.map(({ order, patientName: name }) => ({ ...order, patientName: name })),
      total,
      query.page,
      query.pageSize,
    );
  }

  async adminGetOrder(id: string): Promise<TestOrder & { result: TestResult | null }> {
    const [order] = await this.db.select().from(testOrders).where(eq(testOrders.id, id));
    if (!order) throw new NotFoundAppException('Test');
    const [result] = await this.db.select().from(testResults).where(eq(testResults.orderId, id));
    return { ...order, result: result ?? null };
  }

  async adminCreateOrder(staffId: string, input: CreateTestOrderDto) {
    const [patient] = await this.db.select({ id: patients.id }).from(patients).where(eq(patients.id, input.patientId));
    if (!patient) throw new NotFoundAppException('Patient');
    const [order] = await this.db
      .insert(testOrders)
      .values({
        patientId: patient.id,
        reference: `LC-TEST-${nanoidRef()}`,
        checkType: input.checkType,
        status: 'appointment_arranged',
        fundingRoute: input.fundingRoute ?? null,
        appointmentAt: input.appointmentAt ? new Date(input.appointmentAt) : null,
      })
      .returning();
    await this.record(staffId, order.id, { event: 'created', checkType: order.checkType });
    return order;
  }

  async adminUpdateOrder(staffId: string, id: string, input: UpdateTestOrderDto) {
    const order = await this.adminGetOrder(id);
    if (order.status === 'results_available' || order.status === 'cancelled') {
      throw new AppException('TEST_CLOSED', `This test is already ${order.status.replace('_', ' ')}.`, HttpStatus.CONFLICT);
    }
    if (input.status) assertTransition(TEST_TRANSITIONS, order.status, input.status, 'TEST_STATUS_NOT_ALLOWED');

    const now = new Date();
    const [updated] = await this.db
      .update(testOrders)
      .set({
        ...(input.status && { status: input.status }),
        ...(input.status === 'sample_collected' && { sampleCollectedAt: now }),
        ...(input.status === 'laboratory_processing' && { laboratoryReceivedAt: now }),
        ...(input.status === 'cancelled' && { cancelledAt: now }),
        // A repeat sample starts the collection again
        ...(input.status === 'appointment_arranged' && { sampleCollectedAt: null, laboratoryReceivedAt: null }),
        ...(input.appointmentAt && { appointmentAt: new Date(input.appointmentAt) }),
        ...(input.delayNote !== undefined && { delayNote: input.delayNote }),
        updatedAt: now,
      })
      // Conditional on the status read above, so two staff can't move the same test at once
      .where(and(eq(testOrders.id, id), eq(testOrders.status, order.status)))
      .returning();
    if (!updated) {
      throw new AppException('TEST_CHANGED', 'Someone else updated this test. Reload it and try again.', HttpStatus.CONFLICT);
    }
    await this.record(staffId, id, { from: order.status, to: input.status ?? order.status });
    return updated;
  }

  /** Records the clinician's reviewed result and releases it to the patient. */
  async adminReleaseResult(staffId: string, id: string, input: ReleaseTestResultDto) {
    const order = await this.adminGetOrder(id);
    if (order.status !== 'clinical_review') {
      throw new AppException('TEST_NOT_IN_REVIEW', 'A result can only be released once the test is in clinical review.', HttpStatus.CONFLICT);
    }
    const [reviewer] = await this.db.select({ name: staffAccounts.fullName }).from(staffAccounts).where(eq(staffAccounts.id, staffId));
    const now = new Date();

    return this.db.transaction(async (tx) => {
      const [released] = await tx
        .update(testOrders)
        .set({ status: 'results_available', resultsAvailableAt: now, delayNote: null, updatedAt: now })
        .where(and(eq(testOrders.id, id), eq(testOrders.status, 'clinical_review')))
        .returning();
      if (!released) {
        throw new AppException('TEST_CHANGED', 'Someone else updated this test. Reload it and try again.', HttpStatus.CONFLICT);
      }
      const [result] = await tx
        .insert(testResults)
        .values({ orderId: id, ...input, reviewedByStaffId: staffId, reviewerName: reviewer?.name ?? null, reviewedAt: now })
        .returning();
      await this.record(staffId, id, { event: 'result_released', followUpRequired: input.followUpRequired });
      return { ...released, result };
    });
  }
}
