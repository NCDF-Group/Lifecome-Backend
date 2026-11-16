import 'dotenv/config';

import { asc, eq, inArray, like } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import { patients, staffAccounts, testCheckPrices, testOrders, testResults, userAccounts } from './schema';

/**
 * `npm run db:seed:tests` - MOCK DATA for trying out Tests and health checks end to end:
 *
 *  - a self-pay price for each of the five checks (`GET /tests/checks/:checkType`)
 *  - six tests for one patient, one in each state the app shows: awaiting sample, at the
 *    laboratory with a delay note, in clinical review, repeat sample needed, and two released
 *    results (one routine, one needing follow-up)
 *
 * The prices, clinic and results are placeholders, not real clinical data: replace the prices
 * with the agreed fees and remove the seeded tests before launch (`npm run db:seed:tests -- --remove`).
 * Seeded tests have references starting LC-TEST-SEED- so they're easy to find.
 *
 * Refuses to run unless SEED_DEMO=yes. Targets the patient whose sign-in email is SEED_PATIENT_EMAIL.
 * Safe to re-run: prices are updated and existing seeded tests are left alone.
 */

const SEED_PREFIX = 'LC-TEST-SEED-';
const CLINIC = 'LifeCome Clinic, London';

const PRICES = [
  {
    checkType: 'general_health',
    pricePence: 8900,
    includes: ['Health and lifestyle discussion with a clinician', 'Blood pressure and body measurements', 'Individual risk review and follow-up plan'],
  },
  {
    checkType: 'diabetes_cholesterol',
    pricePence: 6900,
    includes: ['Clinician-selected glucose, HbA1c or lipid tests', 'Laboratory processing', 'Clinician-reviewed results and next steps'],
  },
  {
    checkType: 'sexual_health',
    pricePence: 9900,
    includes: ['Exposure-history and suitability review', 'Chlamydia, gonorrhoea, HIV and syphilis tests as appropriate', 'Clinician-reviewed results and an agreed next step'],
  },
  {
    checkType: 'blood_urine',
    pricePence: 5900,
    includes: ['Discussion of symptoms, medicines and any existing test request', 'Agreed blood or urine samples', 'Laboratory processing and clinician review'],
  },
  {
    checkType: 'heart_breathing',
    pricePence: 12900,
    includes: ['Clinical assessment of your symptoms and history', 'Blood pressure, ECG or peak flow where appropriate', 'Explanation of findings and next steps'],
  },
] as const;

const DAY = 24 * 60 * 60 * 1000;
const at = (daysFromNow: number, hour = 10, minute = 30) => {
  const date = new Date(Date.now() + daysFromNow * DAY);
  date.setUTCHours(hour, minute, 0, 0);
  return date;
};

interface SeedTest {
  code: string;
  checkType: string;
  status: string;
  appointmentDays: number;
  createdDays: number;
  delayNote?: string;
  result?: { findings: string; interpretation: string; nextStep: string; followUpRequired: boolean };
}

// Ordered oldest first; the app follows the newest test still in progress (awaiting sample)
const TESTS: SeedTest[] = [
  {
    code: 'SEED01',
    checkType: 'general_health',
    status: 'results_available',
    appointmentDays: -40,
    createdDays: -45,
    result: {
      findings: 'Blood pressure 148/94 mmHg. BMI 27.1. Total cholesterol 6.4 mmol/L.',
      interpretation: 'Your blood pressure and cholesterol are above the recommended range. This needs to be looked at alongside your history before any decision about treatment.',
      nextStep: 'Book a GP review to discuss home blood pressure monitoring and cholesterol management.',
      followUpRequired: true,
    },
  },
  {
    code: 'SEED02',
    checkType: 'sexual_health',
    status: 'results_available',
    appointmentDays: -20,
    createdDays: -24,
    result: {
      findings: 'Chlamydia: not detected. Gonorrhoea: not detected. HIV: not detected. Syphilis: not detected.',
      interpretation: 'No infection was detected in the samples tested. A result reflects exposures up to the window period before your sample was taken.',
      nextStep: 'No treatment is needed. Consider repeat testing after any new exposure, or if you develop symptoms.',
      followUpRequired: false,
    },
  },
  { code: 'SEED03', checkType: 'diabetes_cholesterol', status: 'repeat_sample_needed', appointmentDays: -12, createdDays: -15 },
  { code: 'SEED04', checkType: 'heart_breathing', status: 'clinical_review', appointmentDays: -8, createdDays: -10 },
  {
    code: 'SEED05',
    checkType: 'blood_urine',
    status: 'laboratory_processing',
    appointmentDays: -6,
    createdDays: -7,
    delayNote: 'The laboratory needs a few more days to complete one of your tests. We expect your results by the end of next week.',
  },
  { code: 'SEED06', checkType: 'sexual_health', status: 'appointment_arranged', appointmentDays: 3, createdDays: -1 },
];

async function main(): Promise<void> {
  if (process.env.SEED_DEMO !== 'yes') {
    throw new Error('Set SEED_DEMO=yes to confirm you want to seed mock test data into this database.');
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set.');
  const email = process.env.SEED_PATIENT_EMAIL?.trim().toLowerCase();

  const sql = postgres(databaseUrl, { max: 1 });
  const db = drizzle(sql);
  try {
    if (process.argv.includes('--remove')) {
      const removed = await db.delete(testOrders).where(like(testOrders.reference, `${SEED_PREFIX}%`)).returning({ id: testOrders.id });
      console.log(`Removed ${removed.length} seeded tests. Prices are kept; update them to the agreed fees.`);
      return;
    }

    for (const price of PRICES) {
      await db
        .insert(testCheckPrices)
        .values({ ...price, includes: [...price.includes], location: CLINIC })
        .onConflictDoUpdate({
          target: testCheckPrices.checkType,
          set: { pricePence: price.pricePence, includes: [...price.includes], location: CLINIC, isActive: true, updatedAt: new Date() },
        });
    }
    console.log(`Prices set for ${PRICES.length} checks`);

    if (!email) {
      console.log('SEED_PATIENT_EMAIL is not set, so no tests were added.');
      return;
    }
    const [patient] = await db
      .select({ id: patients.id })
      .from(patients)
      .innerJoin(userAccounts, eq(patients.userAccountId, userAccounts.id))
      .where(eq(userAccounts.email, email));
    if (!patient) throw new Error(`No patient profile for ${email}. Sign up and finish the profile first.`);

    // Results are signed off by a clinician; fall back to any staff account
    const [clinician] = await db.select().from(staffAccounts).where(eq(staffAccounts.role, 'clinician')).orderBy(asc(staffAccounts.createdAt)).limit(1);
    const reviewer = clinician ?? (await db.select().from(staffAccounts).orderBy(asc(staffAccounts.createdAt)).limit(1))[0];
    if (!reviewer) throw new Error('No staff account to sign off the results. Run npm run db:seed:staff first.');

    const references = TESTS.map((test) => `${SEED_PREFIX}${test.code}`);
    const existing = new Set(
      (await db.select({ reference: testOrders.reference }).from(testOrders).where(inArray(testOrders.reference, references))).map((row) => row.reference),
    );

    let added = 0;
    for (const test of TESTS) {
      const reference = `${SEED_PREFIX}${test.code}`;
      if (existing.has(reference)) continue;
      const price = PRICES.find((item) => item.checkType === test.checkType)!;
      const appointmentAt = at(test.appointmentDays);
      const collected = test.status !== 'appointment_arranged' && test.status !== 'repeat_sample_needed';
      const atLab = ['laboratory_processing', 'clinical_review', 'results_available'].includes(test.status);
      const released = test.status === 'results_available';
      const created = at(test.createdDays, 9, 0);

      const [order] = await db
        .insert(testOrders)
        .values({
          patientId: patient.id,
          reference,
          checkType: test.checkType,
          status: test.status,
          fundingRoute: 'self_pay',
          appointmentAt,
          location: CLINIC,
          paymentStatus: 'paid',
          totalPence: price.pricePence,
          paidAt: created,
          hasSymptoms: false,
          notificationPreference: 'in_app',
          callbackPreference: 'ask_first',
          termsAcceptedAt: created,
          delayNote: test.delayNote ?? null,
          sampleCollectedAt: collected ? appointmentAt : null,
          laboratoryReceivedAt: atLab ? new Date(appointmentAt.getTime() + DAY) : null,
          resultsAvailableAt: released ? new Date(appointmentAt.getTime() + 4 * DAY) : null,
          createdAt: created,
          updatedAt: created,
        })
        .returning();

      if (test.result) {
        await db.insert(testResults).values({
          orderId: order.id,
          ...test.result,
          reviewedByStaffId: reviewer.id,
          reviewerName: reviewer.fullName,
          reviewedAt: new Date(appointmentAt.getTime() + 4 * DAY),
        });
      }
      added += 1;
    }
    console.log(`Added ${added} seeded tests for ${email} (${TESTS.length - added} already there)`);
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  console.error('Seeding tests failed:', error);
  process.exit(1);
});
