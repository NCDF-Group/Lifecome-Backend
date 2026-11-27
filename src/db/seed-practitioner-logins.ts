import 'dotenv/config';

import { and, eq, inArray, like } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import { hashPassword } from '../common/security/password';
import { providers, staffAccounts } from './schema';

/**
 * `npm run db:seed:practitioner-logins` - MOCK DATA: clinician logins for the placeholder practitioners
 * that `db:seed:demo`, `db:seed:clinics` and `db:seed:wellbeing` create, so each one shows on the
 * console's "Staff & roles" page and can sign in to the clinician workspace to see their bookings
 * and start video calls.
 *
 * Each login is `firstname.lastname@<SEED_PRACTITIONER_EMAIL_DOMAIN>` (default mock.lifecomelive.com),
 * linked to the practitioner, with the one password in SEED_PRACTITIONER_PASSWORD. The password is
 * never printed. A practitioner that's missing, or already has a login, is skipped.
 *
 * In production (the image has no tsx): `node dist/db/seed-practitioner-logins.js`.
 * Remove the logins before launch with `-- --remove` (they're suspended instead if they're
 * referenced elsewhere, e.g. by an audit entry).
 *
 * Refuses to run unless SEED_DEMO=yes. Safe to re-run.
 */

/** Every placeholder practitioner the mock seeds create; none is a real person */
const MOCK_PRACTITIONERS = [
  'Dr Adaeze Okafor',
  'Dr Musa Bello',
  'Dr Ngozi Eze',
  'Dr Samuel Adeyemi',
  'Dr Maya Patel',
  'Jordan Ellis',
  'Amara Okafor',
];

const emailFor = (displayName: string, domain: string) =>
  `${displayName
    .replace(/^Dr\.?\s+/i, '')
    .toLowerCase()
    .replace(/[^a-z]+/g, '.')
    .replace(/^\.|\.$/g, '')}@${domain}`;

type Db = ReturnType<typeof drizzle>;

async function main(): Promise<void> {
  if (process.env.SEED_DEMO !== 'yes') {
    throw new Error('Set SEED_DEMO=yes to confirm you want to add mock practitioner logins to this database.');
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set.');
  const domain = (process.env.SEED_PRACTITIONER_EMAIL_DOMAIN ?? 'mock.lifecomelive.com').trim().toLowerCase();

  const sql = postgres(databaseUrl, { max: 1 });
  const db = drizzle(sql);
  try {
    if (process.argv.includes('--remove')) {
      await remove(db, domain);
      return;
    }

    const password = process.env.SEED_PRACTITIONER_PASSWORD ?? '';
    if (password.length < 10) throw new Error('Set SEED_PRACTITIONER_PASSWORD (10+ characters) for the practitioner logins.');

    const found = await db
      .select({ id: providers.id, displayName: providers.displayName })
      .from(providers)
      .where(inArray(providers.displayName, MOCK_PRACTITIONERS));
    const linked = new Set(
      (await db.select({ providerId: staffAccounts.providerId }).from(staffAccounts)).map((row) => row.providerId).filter(Boolean),
    );

    for (const name of MOCK_PRACTITIONERS) {
      const matches = found.filter((provider) => provider.displayName === name);
      if (matches.length === 0) {
        console.log(`Skipped ${name}: no practitioner with that name.`);
        continue;
      }
      if (matches.length > 1) {
        console.log(`Skipped ${name}: ${matches.length} practitioners have that name, so it's unclear which to link.`);
        continue;
      }
      const [provider] = matches;
      const email = emailFor(name, domain);
      if (linked.has(provider.id)) {
        console.log(`Skipped ${name}: already has a login.`);
        continue;
      }
      const [existing] = await db.select({ id: staffAccounts.id }).from(staffAccounts).where(eq(staffAccounts.email, email));
      if (existing) {
        console.log(`Skipped ${name}: ${email} is already taken.`);
        continue;
      }
      await db.insert(staffAccounts).values({
        email,
        passwordHash: await hashPassword(password),
        fullName: name,
        role: 'clinician',
        providerId: provider.id,
        status: 'active',
      });
      console.log(`Created clinician login ${email} for ${name}.`);
    }
  } finally {
    await sql.end();
  }
}

/** Only logins this script made: clinicians on the mock domain */
async function remove(db: Db, domain: string): Promise<void> {
  const logins = await db
    .select({ id: staffAccounts.id, email: staffAccounts.email })
    .from(staffAccounts)
    .where(and(eq(staffAccounts.role, 'clinician'), like(staffAccounts.email, `%@${domain}`)));
  for (const login of logins) {
    try {
      await db.delete(staffAccounts).where(eq(staffAccounts.id, login.id));
      console.log(`Removed ${login.email}.`);
    } catch {
      // Something still points at this account, so it's switched off instead
      await db.update(staffAccounts).set({ status: 'suspended', providerId: null, updatedAt: new Date() }).where(eq(staffAccounts.id, login.id));
      console.log(`Suspended ${login.email} (still referenced elsewhere).`);
    }
  }
  if (logins.length === 0) console.log(`No mock practitioner logins on ${domain} to remove.`);
}

main().catch((error: unknown) => {
  console.error('Adding mock practitioner logins failed:', error);
  process.exit(1);
});
