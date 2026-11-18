import 'dotenv/config';

import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import postgres from 'postgres';

import { hashPassword } from '../common/security/password';
import { staffAccounts } from './schema';

/**
 * One-time bootstrap/reset for the platform master admin.
 *
 * Unlike `seed-staff.ts`, this command intentionally updates the existing master account's
 * email and password from SEED_ADMIN_* so it can be used for a planned credential rotation.
 * Run it manually; it is not part of application startup or deployment migrations.
 */
async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set.');

  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  const fullName = process.env.SEED_ADMIN_NAME?.trim() || 'Platform Administrator';
  if (!email || !password) {
    throw new Error('SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD must be set.');
  }

  const sql = postgres(databaseUrl, { max: 1 });
  const db = drizzle(sql, { schema: { staffAccounts } });

  try {
    const passwordHash = await hashPassword(password);
    let operation: 'created' | 'updated' = 'created';

    await db.transaction(async (tx) => {
      const masters = await tx
        .select({ id: staffAccounts.id })
        .from(staffAccounts)
        .where(eq(staffAccounts.isMaster, true));

      if (masters.length > 1) {
        throw new Error('More than one master admin exists; refusing to change accounts.');
      }

      const [target] = await tx
        .select({ id: staffAccounts.id, isMaster: staffAccounts.isMaster })
        .from(staffAccounts)
        .where(eq(staffAccounts.email, email));

      const masterId = masters[0]?.id;
      if (target && target.id !== masterId) {
        throw new Error('SEED_ADMIN_EMAIL is already assigned to a different staff account.');
      }

      const now = new Date();
      if (masterId) {
        await tx
          .update(staffAccounts)
          .set({
            email,
            passwordHash,
            fullName,
            role: 'platform_administrator',
            providerId: null,
            status: 'active',
            updatedAt: now,
          })
          .where(eq(staffAccounts.id, masterId));
        operation = 'updated';
      } else if (target) {
        await tx
          .update(staffAccounts)
          .set({
            passwordHash,
            fullName,
            role: 'platform_administrator',
            providerId: null,
            status: 'active',
            isMaster: true,
            updatedAt: now,
          })
          .where(eq(staffAccounts.id, target.id));
        operation = 'updated';
      } else {
        await tx.insert(staffAccounts).values({
          email,
          passwordHash,
          fullName,
          role: 'platform_administrator',
          isMaster: true,
          status: 'active',
        });
      }
    });

    console.log(`Master admin ${operation}: ${email}.`);
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  console.error('Master admin seed failed:', error);
  process.exit(1);
});
