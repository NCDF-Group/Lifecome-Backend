import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../common/config/configuration';
import type { EmailService } from '../../common/email/email.service';
import type { Database } from '../../db/client';
import { StaffService } from './staff.service';

const MASTER_ID = '00000000-0000-4000-8000-000000000001';
const ADMIN_ID = '00000000-0000-4000-8000-000000000002';
const TARGET_ID = '00000000-0000-4000-8000-000000000003';

const accounts: Record<string, { id: string; isMaster: boolean; status: string; role: string; providerId: null }> = {
  [MASTER_ID]: { id: MASTER_ID, isMaster: true, status: 'active', role: 'platform_administrator', providerId: null },
  [ADMIN_ID]: { id: ADMIN_ID, isMaster: false, status: 'active', role: 'platform_administrator', providerId: null },
  [TARGET_ID]: { id: TARGET_ID, isMaster: false, status: 'active', role: 'support_agent', providerId: null },
};

/** Answers each `select ... where(id)` from `accounts`, in the order the service asks for them. */
function fakeDb(lookups: string[]) {
  const writes: unknown[] = [];
  const db = {
    select: () => ({
      from: () => ({ where: () => Promise.resolve(lookups.length ? [accounts[lookups.shift()!]].filter(Boolean) : []) }),
    }),
    insert: () => ({
      values: (values: unknown) => {
        writes.push(values);
        return { returning: () => Promise.resolve([{ id: 'new', email: 'n@lifecome.test', fullName: 'New', role: 'support_agent' }]) };
      },
    }),
    update: () => ({
      set: (values: unknown) => {
        writes.push(values);
        return { where: () => ({ returning: () => Promise.resolve([{ ...accounts[TARGET_ID], ...(values as object) }]) }) };
      },
    }),
  };
  return { db: db as unknown as Database, writes };
}

const email = { send: vi.fn().mockResolvedValue(true) } as unknown as EmailService;
const config = { staffInviteBaseUrl: 'https://admin.lifecome.test/invite' } as unknown as AppConfigService;
const newStaff = { email: 'n@lifecome.test', password: 'long-enough-1', fullName: 'New', role: 'support_agent' as const };

describe('master admin', () => {
  it('lets the master create a staff account', async () => {
    // actor check, then the email-taken check finds nothing
    const { db, writes } = fakeDb([MASTER_ID, 'none']);
    await new StaffService(db, email, config).create(MASTER_ID, newStaff);
    expect(writes).toHaveLength(1);
  });

  it('refuses account creation by any other admin', async () => {
    const { db, writes } = fakeDb([ADMIN_ID]);
    await expect(new StaffService(db, email, config).create(ADMIN_ID, newStaff)).rejects.toMatchObject({ code: 'MASTER_ADMIN_REQUIRED' });
    expect(writes).toHaveLength(0);
  });

  it('refuses role changes by any other admin', async () => {
    const { db } = fakeDb([ADMIN_ID]);
    await expect(new StaffService(db, email, config).update(ADMIN_ID, TARGET_ID, { role: 'hmo_operations' })).rejects.toMatchObject({
      code: 'MASTER_ADMIN_REQUIRED',
    });
  });

  it('lets the master assign a role', async () => {
    const { db, writes } = fakeDb([MASTER_ID, TARGET_ID]);
    const updated = await new StaffService(db, email, config).update(MASTER_ID, TARGET_ID, { role: 'hmo_operations' });
    expect(updated.role).toBe('hmo_operations');
    expect(writes).toHaveLength(1);
  });

  it("protects the master's own role and status", async () => {
    const { db } = fakeDb([MASTER_ID, MASTER_ID]);
    await expect(new StaffService(db, email, config).update(MASTER_ID, MASTER_ID, { status: 'suspended' })).rejects.toMatchObject({
      code: 'MASTER_ADMIN_PROTECTED',
    });
  });
});
