import { describe, expect, it, vi } from 'vitest';

import { ROLES_KEY } from '../../common/auth/roles.decorator';
import { CreateWellbeingCheckInSchema, ListWellbeingCheckInsQuerySchema, SaveWellbeingPlanSchema } from './dto/wellbeing.dto';
import { WellbeingAdminController } from './wellbeing-admin.controller';
import { WellbeingPlanService } from './wellbeing-plan.service';

/** A query chain that resolves to `rows`, whichever builder methods the service calls on it. */
function query(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const method of ['select', 'from', 'where', 'innerJoin', 'update', 'set', 'returning', 'orderBy', 'limit', 'offset']) {
    chain[method] = () => chain;
  }
  chain.then = (resolve: (value: unknown[]) => unknown) => resolve(rows);
  return chain;
}

function createService({ selects = [], updates = [] }: { selects?: unknown[][]; updates?: unknown[][] } = {}) {
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const db = { select: vi.fn(() => query(selects.shift() ?? [])), update: vi.fn(() => query(updates.shift() ?? [])) };
  const patients = { getByUserAccountId: vi.fn().mockResolvedValue(undefined) };
  return { service: new WellbeingPlanService(db as never, patients as never, audit as never), audit, db };
}

const CHECK_IN_ID = '11111111-1111-4111-8111-111111111111';
const STAFF_ID = '22222222-2222-4222-8222-222222222222';

describe('WellbeingPlanService', () => {
  it('reports no plan rather than failing for a patient without a profile yet', async () => {
    const { service } = createService();
    await expect(service.getMyPlan('account')).resolves.toEqual({ plan: null, latestCheckIn: null });
    await expect(service.listMyCheckIns('account')).resolves.toEqual([]);
  });

  it('audits who read a check-in, without copying the answers into the audit log', async () => {
    const answers = { id: CHECK_IN_ID, helpWith: 'PRIVATE ANSWER', wentWell: 'PRIVATE ANSWER' };
    const { service, audit } = createService({ selects: [[answers]] });

    await expect(service.adminGetCheckIn(STAFF_ID, CHECK_IN_ID)).resolves.toEqual(answers);

    expect(audit.record).toHaveBeenCalledOnce();
    expect(audit.record.mock.calls[0][0]).toMatchObject({ actorType: 'staff', actorId: STAFF_ID, action: 'record_viewed', resourceId: CHECK_IN_ID });
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain('PRIVATE ANSWER');
  });

  it('does not audit a read that found nothing', async () => {
    const { service, audit } = createService({ selects: [[]] });
    await expect(service.adminGetCheckIn(STAFF_ID, CHECK_IN_ID)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('keeps the staff note out of the audit log when reviewing', async () => {
    const { service, audit } = createService({ updates: [[{ id: CHECK_IN_ID, reviewedAt: new Date() }]] });
    await service.adminReviewCheckIn(STAFF_ID, CHECK_IN_ID, { note: 'PRIVATE NOTE' });
    expect(audit.record).toHaveBeenCalledOnce();
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain('PRIVATE NOTE');
  });

  it('refuses to review the same check-in twice', async () => {
    const { service, audit } = createService({ updates: [[]], selects: [[{ id: CHECK_IN_ID }]] });
    await expect(service.adminReviewCheckIn(STAFF_ID, CHECK_IN_ID, {})).rejects.toMatchObject({ code: 'CHECK_IN_ALREADY_REVIEWED' });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('reports a missing check-in as not found when reviewing', async () => {
    const { service } = createService({ updates: [[]], selects: [[]] });
    await expect(service.adminReviewCheckIn(STAFF_ID, CHECK_IN_ID, {})).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('wellbeing validation', () => {
  it('only accepts a whole rating from 1 to 5', () => {
    for (const rating of [1, 5]) expect(CreateWellbeingCheckInSchema.safeParse({ rating }).success).toBe(true);
    for (const rating of [0, 6, 2.5, '3', undefined]) expect(CreateWellbeingCheckInSchema.safeParse({ rating }).success).toBe(false);
  });

  it('trims answers and limits their length', () => {
    expect(CreateWellbeingCheckInSchema.parse({ rating: 3, helpWith: '  sleep  ' }).helpWith).toBe('sleep');
    expect(CreateWellbeingCheckInSchema.safeParse({ rating: 3, helpWith: 'x'.repeat(1001) }).success).toBe(false);
  });

  it('needs a real goal', () => {
    expect(SaveWellbeingPlanSchema.safeParse({ goal: '   ' }).success).toBe(false);
    expect(SaveWellbeingPlanSchema.safeParse({ goal: 'Sleep better' }).success).toBe(true);
  });

  it('defaults the staff queue to what still needs reading', () => {
    expect(ListWellbeingCheckInsQuerySchema.parse({}).status).toBe('pending');
  });
});

describe('WellbeingAdminController', () => {
  it('keeps the queue away from support agents and clinicians', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, WellbeingAdminController) as string[];
    expect(roles).toEqual(['platform_administrator', 'clinical_administrator']);
  });
});
