import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';

import { DRIZZLE, type Database } from '../../db/client';
import { coveragePlans, payers } from '../../db/schema';
import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { AuditService } from '../audit/audit.service';
import { PayerAdapterRegistry } from './adapters/payer-adapter.registry';
import type { CreateCoveragePlanDto, CreatePayerDto, UpdatePayerDto } from './dto/payer.dto';
import type { CoveragePlan, Payer } from './payer.service';

/**
 * `/admin/payers` - the HMO registry. Adding a payer here is config, not code (blueprint §9), but it
 * only goes live for patients once an adapter for its code is registered in `PayerAdapterRegistry`.
 */
@Injectable()
export class PayerAdminService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly registry: PayerAdapterRegistry,
    private readonly audit: AuditService,
  ) {}

  /** Every payer, live or not, with whether its adapter is connected. */
  async list(): Promise<(Payer & { adapterConnected: boolean })[]> {
    const rows = await this.db.select().from(payers).orderBy(asc(payers.displayOrder), asc(payers.name));
    return rows.map((payer) => ({ ...payer, adapterConnected: this.registry.has(payer.code) }));
  }

  async get(id: string): Promise<Payer & { adapterConnected: boolean; coveragePlans: CoveragePlan[] }> {
    const [payer] = await this.db.select().from(payers).where(eq(payers.id, id));
    if (!payer) throw new NotFoundAppException('Payer');
    const plans = await this.db.select().from(coveragePlans).where(eq(coveragePlans.payerId, id)).orderBy(asc(coveragePlans.name));
    return { ...payer, adapterConnected: this.registry.has(payer.code), coveragePlans: plans };
  }

  async create(staffId: string, input: CreatePayerDto): Promise<Payer> {
    const [existing] = await this.db.select({ id: payers.id }).from(payers).where(eq(payers.code, input.code));
    if (existing) throw new AppException('PAYER_CODE_TAKEN', 'A payer with this code already exists.', HttpStatus.CONFLICT);

    const [payer] = await this.db.insert(payers).values({ ...input, isLive: false }).returning();
    await this.recordChange(staffId, payer.id, { event: 'created', code: payer.code });
    return payer;
  }

  async update(staffId: string, id: string, input: UpdatePayerDto): Promise<Payer> {
    const payer = await this.get(id);
    // A live payer without an adapter would fail every patient's membership check with a 502
    if (input.isLive && !this.registry.has(payer.code)) {
      throw new AppException(
        'PAYER_ADAPTER_NOT_CONFIGURED',
        `No integration is connected for ${payer.code} yet, so it cannot go live.`,
        HttpStatus.CONFLICT,
      );
    }
    const [updated] = await this.db
      .update(payers)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(payers.id, id))
      .returning();
    await this.recordChange(staffId, id, input);
    return updated;
  }

  async createCoveragePlan(staffId: string, payerId: string, input: CreateCoveragePlanDto): Promise<CoveragePlan> {
    const payer = await this.get(payerId);
    if (payer.coveragePlans.some((plan) => plan.planCode === input.planCode)) {
      throw new AppException('PLAN_CODE_TAKEN', 'This payer already has a plan with this code.', HttpStatus.CONFLICT);
    }
    const [plan] = await this.db
      .insert(coveragePlans)
      .values({
        payerId,
        planCode: input.planCode,
        name: input.name,
        ...(input.benefitRules && { benefitRules: input.benefitRules }),
        ...(input.effectiveFrom && { effectiveFrom: new Date(`${input.effectiveFrom}T00:00:00Z`) }),
        ...(input.effectiveTo && { effectiveTo: new Date(`${input.effectiveTo}T00:00:00Z`) }),
      })
      .returning();
    await this.recordChange(staffId, payerId, { event: 'coverage_plan_created', planCode: plan.planCode });
    return plan;
  }

  private recordChange(staffId: string, payerId: string, change: object): Promise<void> {
    return this.audit.record({
      actorType: 'staff',
      actorId: staffId,
      action: 'admin_action',
      resourceType: 'payer',
      resourceId: payerId,
      metadata: { ...change },
    });
  }
}
