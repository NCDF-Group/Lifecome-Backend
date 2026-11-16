import 'dotenv/config';

import { and, eq, gt, inArray, isNull, notInArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import { appointments, availabilitySlots, providers } from './schema';

/**
 * `npm run db:seed:wellbeing` - MOCK DATA for trying out wellbeing booking end to end:
 *
 *  - two wellbeing practitioners, offering online sessions
 *  - two weeks of weekday online session times for each
 *
 * The practitioners are placeholders, not real people. Remove them before launch with
 * `npm run db:seed:wellbeing -- --remove`. The wellbeing services and their fees are not mock data:
 * they come from migration 0025 and stay.
 *
 * Refuses to run unless SEED_DEMO=yes. Safe to re-run: it only adds what's missing, and tops up
 * times so there are always two weeks ahead.
 */

/** Must match WELLBEING_SPECIALTY in the patient portal, which lists practitioners by it. */
const WELLBEING_SPECIALTY = 'Wellbeing Practitioner';

const PRACTITIONERS = [
  { displayName: 'Jordan Ellis', languages: ['English'] },
  { displayName: 'Amara Okafor', languages: ['English', 'Igbo'] },
];
const SEED_NAMES = PRACTITIONERS.map((practitioner) => practitioner.displayName);

/** Online session times, in UK time. Each practitioner gets a different subset. */
const SLOT_TIMES_UK = [
  [10, 0],
  [12, 0],
  [14, 0],
  [16, 0],
];

const DAY = 86_400_000;

/** A UK wall-clock time on a given day as an instant, allowing for British Summer Time. */
function ukTime(day: Date, hour: number, minute: number): Date {
  const asUtc = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour, minute);
  const ukHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: 'numeric', hourCycle: 'h23' }).format(new Date(asUtc)));
  return new Date(asUtc - (ukHour - hour) * 60 * 60 * 1000);
}

type Db = ReturnType<typeof drizzle>;

async function main(): Promise<void> {
  if (process.env.SEED_DEMO !== 'yes') {
    throw new Error('Set SEED_DEMO=yes to confirm you want to seed mock wellbeing practitioners into this database.');
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set.');

  const sql = postgres(databaseUrl, { max: 1 });
  const db = drizzle(sql);
  try {
    if (process.argv.includes('--remove')) {
      await remove(db);
      return;
    }

    let added = 0;
    const now = Date.now();
    for (const [index, practitioner] of PRACTITIONERS.entries()) {
      const providerId = await findOrCreatePractitioner(db, practitioner);
      const upcoming = await db
        .select({ startsAt: availabilitySlots.startsAt })
        .from(availabilitySlots)
        .where(and(eq(availabilitySlots.providerId, providerId), gt(availabilitySlots.startsAt, new Date(now))));
      const taken = new Set(upcoming.map((slot) => slot.startsAt.getTime()));

      for (let offset = 1; offset <= 14; offset += 1) {
        const day = new Date(now + offset * DAY);
        if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
        // Each practitioner skips a different time each day, so the two don't mirror each other
        for (const [slotIndex, [hour, minute]] of SLOT_TIMES_UK.entries()) {
          if ((slotIndex + index + offset) % 4 === 0) continue;
          const startsAt = ukTime(day, hour, minute);
          if (taken.has(startsAt.getTime())) continue;
          // No clinic: these are online times
          await db.insert(availabilitySlots).values({ providerId, startsAt, durationMinutes: 30 });
          added += 1;
        }
      }
    }
    console.log(`Added ${added} online wellbeing session times.`);
  } finally {
    await sql.end();
  }
}

async function findOrCreatePractitioner(db: Db, practitioner: (typeof PRACTITIONERS)[number]) {
  const [existing] = await db
    .select({ id: providers.id })
    .from(providers)
    .where(and(eq(providers.displayName, practitioner.displayName), eq(providers.specialty, WELLBEING_SPECIALTY)));
  if (existing) return existing.id;
  const [created] = await db
    .insert(providers)
    .values({ ...practitioner, specialty: WELLBEING_SPECIALTY, consultationModes: ['video'], networkStatus: 'active' })
    .returning({ id: providers.id });
  console.log(`Added wellbeing practitioner ${practitioner.displayName}`);
  return created.id;
}

/**
 * Deletes the seeded practitioners' open times, then the practitioners themselves. A practitioner
 * with a booked session is kept, with that session's time, so the booking still works.
 */
async function remove(db: Db) {
  const seeded = await db
    .select({ id: providers.id })
    .from(providers)
    .where(and(inArray(providers.displayName, SEED_NAMES), eq(providers.specialty, WELLBEING_SPECIALTY)));
  const seededIds = seeded.map((provider) => provider.id);
  if (seededIds.length === 0) {
    console.log('No seeded wellbeing practitioners to remove.');
    return;
  }

  const removedSlots = await db
    .delete(availabilitySlots)
    .where(
      and(
        inArray(availabilitySlots.providerId, seededIds),
        isNull(availabilitySlots.clinicId),
        notInArray(availabilitySlots.id, db.select({ id: appointments.availabilitySlotId }).from(appointments)),
      ),
    )
    .returning({ id: availabilitySlots.id });
  const removedProviders = await db
    .delete(providers)
    .where(and(inArray(providers.id, seededIds), notInArray(providers.id, db.select({ id: appointments.providerId }).from(appointments))))
    .returning({ id: providers.id });

  console.log(`Removed ${removedProviders.length} seeded wellbeing practitioners and ${removedSlots.length} open session times.`);
  const kept = seededIds.length - removedProviders.length;
  if (kept > 0) console.log(`Kept ${kept} practitioners with booked sessions. Cancel those sessions in the console if they were only for testing.`);
}

main().catch((error: unknown) => {
  console.error('Seeding wellbeing practitioners failed:', error);
  process.exit(1);
});
