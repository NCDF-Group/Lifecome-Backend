import 'dotenv/config';

import { and, eq, gt, inArray, notInArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import { appointments, availabilitySlots, operatingClinics, providers } from './schema';

/**
 * `npm run db:seed:clinics` - MOCK DATA for trying out in-clinic GP booking end to end:
 *
 *  - two clinics, with opening hours, access details and arrival instructions
 *  - two weeks of weekday in-person appointment times at each, for a few clinicians
 *
 * Everything here is placeholder content, not real clinics. Remove it before launch with
 * `npm run db:seed:clinics -- --remove`. The seeded clinics have the fixed ids in SEED_CLINIC_IDS.
 *
 * Refuses to run unless SEED_DEMO=yes. Safe to re-run: it only adds what's missing, and tops up
 * times so there are always two weeks ahead.
 */

const CLINICS = [
  {
    id: 'c1a1c000-5eed-4000-8000-000000000001',
    name: 'LifeCome Clinic London Bridge',
    city: 'London',
    address: '12 Tooley Street, London',
    postcode: 'SE1 2TU',
    phone: '020 7946 0321',
    openingHours: 'Mon–Fri, 08:00–18:30',
    accessibilityDetails: 'Step-free entrance and lift to all floors. Accessible toilet on the ground floor.',
    directions: 'A 3-minute walk from London Bridge station. Leave by the Tooley Street exit and turn right.',
    arrivalInstructions: 'Check in at reception on the ground floor 10 minutes before your appointment.',
  },
  {
    id: 'c1a1c000-5eed-4000-8000-000000000002',
    name: 'LifeCome Clinic Manchester',
    city: 'Manchester',
    address: '48 Deansgate, Manchester',
    postcode: 'M3 2EG',
    phone: '0161 496 0478',
    openingHours: 'Mon–Fri, 09:00–17:30',
    accessibilityDetails: 'Step-free entrance. Lift to the first floor clinic rooms.',
    directions: 'A 5-minute walk from Manchester Victoria. Blue Badge parking is available on Bridge Street.',
    arrivalInstructions: 'Take the lift to the first floor and check in at the GP reception desk.',
  },
];
const SEED_CLINIC_IDS = CLINICS.map((clinic) => clinic.id);

/** Who works at which seeded clinic. Clinicians that don't exist yet are added. */
const CLINICIANS = [
  { displayName: 'Dr Samuel Adeyemi', specialty: 'General Practitioner', languages: ['English', 'Yoruba'], city: 'London', state: 'England', clinicId: CLINICS[0].id },
  { displayName: 'Dr Maya Patel', specialty: 'General Practitioner', languages: ['English'], city: 'London', state: 'England', clinicId: CLINICS[0].id },
  { displayName: 'Dr Ngozi Eze', specialty: "Women's Health", languages: ['English', 'Igbo'], city: 'London', state: 'England', clinicId: CLINICS[0].id },
  { displayName: 'Dr Musa Bello', specialty: 'General Practitioner', languages: ['English', 'Hausa'], city: 'Manchester', state: 'England', clinicId: CLINICS[1].id },
];

/** In-person times, in UK time: 09:00, 11:30 and 15:00. Each clinician gets a different subset. */
const SLOT_TIMES_UK = [
  [9, 0],
  [11, 30],
  [15, 0],
];

const DAY = 86_400_000;

/** A UK wall-clock time on a given day as an instant, allowing for British Summer Time. */
function ukTime(day: Date, hour: number, minute: number): Date {
  const asUtc = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour, minute);
  const ukHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: 'numeric', hourCycle: 'h23' }).format(new Date(asUtc)));
  return new Date(asUtc - (ukHour - hour) * 60 * 60 * 1000);
}

async function main(): Promise<void> {
  if (process.env.SEED_DEMO !== 'yes') {
    throw new Error('Set SEED_DEMO=yes to confirm you want to seed mock clinics into this database.');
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

    for (const clinic of CLINICS) {
      const [existing] = await db.select({ id: operatingClinics.id }).from(operatingClinics).where(eq(operatingClinics.id, clinic.id));
      if (existing) continue;
      await db.insert(operatingClinics).values(clinic);
      console.log(`Added clinic ${clinic.name}`);
    }

    let added = 0;
    const now = Date.now();
    for (const [index, clinician] of CLINICIANS.entries()) {
      const { clinicId, ...details } = clinician;
      const providerId = await findOrCreateProvider(db, details);
      const upcoming = await db
        .select({ startsAt: availabilitySlots.startsAt })
        .from(availabilitySlots)
        .where(and(eq(availabilitySlots.providerId, providerId), gt(availabilitySlots.startsAt, new Date(now))));
      const taken = new Set(upcoming.map((slot) => slot.startsAt.getTime()));

      for (let offset = 1; offset <= 14; offset += 1) {
        const day = new Date(now + offset * DAY);
        if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
        // Clinicians at the same clinic start on different times, so the day isn't all one person
        for (const [slotIndex, [hour, minute]] of SLOT_TIMES_UK.entries()) {
          if ((slotIndex + index + offset) % 3 === 0) continue;
          const startsAt = ukTime(day, hour, minute);
          if (taken.has(startsAt.getTime())) continue;
          await db.insert(availabilitySlots).values({ providerId, startsAt, durationMinutes: 30, clinicId });
          added += 1;
        }
      }
    }
    console.log(`Added ${added} in-clinic appointment times.`);
  } finally {
    await sql.end();
  }
}

type Db = ReturnType<typeof drizzle>;

async function findOrCreateProvider(db: Db, clinician: Omit<(typeof CLINICIANS)[number], 'clinicId'>) {
  const [existing] = await db
    .select({ id: providers.id, consultationModes: providers.consultationModes })
    .from(providers)
    .where(eq(providers.displayName, clinician.displayName));
  if (existing) {
    if (!existing.consultationModes.includes('in_person')) {
      await db
        .update(providers)
        .set({ consultationModes: [...existing.consultationModes, 'in_person'] })
        .where(eq(providers.id, existing.id));
    }
    return existing.id;
  }
  const [created] = await db
    .insert(providers)
    .values({ ...clinician, consultationModes: ['video', 'audio', 'in_person'], networkStatus: 'active' })
    .returning({ id: providers.id });
  console.log(`Added provider ${clinician.displayName}`);
  return created.id;
}

/**
 * Deletes the seeded clinics and the times nobody has booked. Times with an appointment are kept,
 * so those appointments still work; they lose the link to the clinic but keep its name and address.
 */
async function remove(db: Db) {
  const removedSlots = await db
    .delete(availabilitySlots)
    .where(
      and(
        inArray(availabilitySlots.clinicId, SEED_CLINIC_IDS),
        notInArray(availabilitySlots.id, db.select({ id: appointments.availabilitySlotId }).from(appointments)),
      ),
    )
    .returning({ id: availabilitySlots.id });
  const keptSlots = await db.select({ id: availabilitySlots.id }).from(availabilitySlots).where(inArray(availabilitySlots.clinicId, SEED_CLINIC_IDS));
  const removedClinics = await db.delete(operatingClinics).where(inArray(operatingClinics.id, SEED_CLINIC_IDS)).returning({ id: operatingClinics.id });
  console.log(`Removed ${removedClinics.length} seeded clinics and ${removedSlots.length} open appointment times.`);
  if (keptSlots.length > 0) console.log(`Kept ${keptSlots.length} booked times. Cancel those appointments in the console if they were only for testing.`);
}

main().catch((error: unknown) => {
  console.error('Seeding clinics failed:', error);
  process.exit(1);
});
