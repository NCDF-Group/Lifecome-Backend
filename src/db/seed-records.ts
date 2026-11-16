import 'dotenv/config';

import { and, eq, inArray, like, sql as rawSql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import {
  appointments,
  availabilitySlots,
  carePlans,
  clinicalNotes,
  clinicalServices,
  diagnosticOrders,
  diagnosticResults,
  documents,
  encounters,
  menopauseAssessments,
  patients,
  prescriptions,
  providers,
  referrals,
  userAccounts,
} from './schema';

/**
 * `npm run db:seed:records` - MOCK DATA for trying out Health records end to end, for the patient
 * whose sign-in email is SEED_PATIENT_EMAIL:
 *
 *  - a general GP consultation with a signed note, care plan, prescription, referral and a
 *    reviewed blood test result
 *  - a menopause consultation with a signed note, care plan and prescription
 *  - a reviewed menopause assessment with the clinician's plan
 *
 * Everything here is placeholder content, not real clinical data. Remove it before launch with
 * `npm run db:seed:records -- --remove`. Seeded prescriptions have references starting LC-RX-SEED
 * and the seeded assessment is marked `{ "seed": true }` in its symptoms, so they're easy to find.
 *
 * Refuses to run unless SEED_DEMO=yes. Safe to re-run: nothing is added twice.
 */

const SEED_RX_PREFIX = 'LC-RX-SEED';
const CLINICIAN = { displayName: 'Dr Maya Patel', specialty: 'General Practitioner', languages: ['English'], city: 'London', state: 'England' };
const MENOPAUSE_CLINICIAN = { displayName: 'Dr Ngozi Eze', specialty: "Women's Health", languages: ['English', 'Igbo'], city: 'London', state: 'England' };

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number, hour = 10, minute = 0) => {
  const date = new Date(Date.now() - days * DAY);
  date.setUTCHours(hour, minute, 0, 0);
  return date;
};

interface SeedConsultation {
  code: string;
  serviceCategory: 'gp' | 'menopause';
  clinician: typeof CLINICIAN;
  daysAgo: number;
  presentingConcern: string;
  note: string;
  carePlan: { summary: string; followUpInDays: number };
  prescription: { medicationName: string; instructions: string; status: string; pharmacy: string | null };
  referral?: { reason: string; referredToDescription: string; specialty: string; nextStep: string; status: string };
  result?: { testName: string; originatingProviderName: string; resultSummary: string };
}

const CONSULTATIONS: SeedConsultation[] = [
  {
    code: '01',
    serviceCategory: 'gp',
    clinician: CLINICIAN,
    daysAgo: 26,
    presentingConcern: 'Headaches and tiredness over the last month',
    note: [
      'Reason for visit: Headaches most afternoons and tiredness for about four weeks.',
      'Observations: Blood pressure 152/96 mmHg (repeated 148/94). Pulse 78, regular. No neurological symptoms reported.',
      'Discussion: Raised blood pressure on two readings. Talked through lifestyle factors including salt, alcohol, sleep and activity. Blood tests requested to check kidney function and cholesterol.',
      'Agreed next steps: Start a low-dose blood pressure tablet, home blood pressure readings for one week, blood tests, and a cardiology opinion because of the family history.',
    ].join('\n\n'),
    carePlan: {
      summary: 'Take your blood pressure every morning and evening for 7 days and send the readings through Messages. Reduce salt and alcohol, and aim for 30 minutes of walking most days. Review with your GP in 4 weeks.',
      followUpInDays: 2,
    },
    prescription: {
      medicationName: 'Amlodipine 5 mg tablets',
      instructions: 'Take one tablet once a day, in the morning. 28 tablets.',
      status: 'sent_to_pharmacy',
      pharmacy: 'LifeCome partner pharmacy, London',
    },
    referral: {
      reason: 'Raised blood pressure with a family history of early heart disease. Please assess cardiovascular risk and advise on management.',
      referredToDescription: 'Cardiology outpatient clinic',
      specialty: 'Cardiology',
      nextStep: 'The cardiology team will contact you to arrange an appointment. Keep taking your blood pressure readings until then.',
      status: 'sent',
    },
    result: {
      testName: 'Kidney function and cholesterol',
      originatingProviderName: 'LifeCome partner laboratory',
      resultSummary:
        'Kidney function is normal (eGFR above 90). Total cholesterol 5.9 mmol/L, slightly above the recommended level. No treatment is needed for cholesterol now; your GP will review it alongside your blood pressure at your follow-up.',
    },
  },
  {
    code: '02',
    serviceCategory: 'menopause',
    clinician: MENOPAUSE_CLINICIAN,
    daysAgo: 9,
    presentingConcern: 'Hot flushes and poor sleep',
    note: [
      'Reason for visit: Hot flushes several times a day, night sweats and broken sleep for about six months. Periods irregular.',
      'Discussion: Symptoms are consistent with the perimenopause. Talked through the benefits and risks of HRT and non-hormonal options. Patient would like to try HRT.',
      'Agreed next steps: Start transdermal oestrogen with progesterone protection, keep a symptom diary, and review in 3 months.',
    ].join('\n\n'),
    carePlan: {
      summary: 'Use one patch twice a week and take the progesterone capsule each night. Keep a symptom diary. Contact the menopause team if you have unexpected bleeding. Treatment review in 3 months.',
      followUpInDays: 81,
    },
    prescription: {
      medicationName: 'Estradiol 50 microgram patches',
      instructions: 'Apply one patch twice a week, on the same two days each week. 8 patches.',
      status: 'issued',
      pharmacy: null,
    },
  },
];

async function main(): Promise<void> {
  if (process.env.SEED_DEMO !== 'yes') {
    throw new Error('Set SEED_DEMO=yes to confirm you want to seed mock health records into this database.');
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

    const email = process.env.SEED_PATIENT_EMAIL?.trim().toLowerCase();
    if (!email) throw new Error('Set SEED_PATIENT_EMAIL to the patient the records belong to.');
    const [patient] = await db
      .select({ id: patients.id })
      .from(patients)
      .innerJoin(userAccounts, eq(patients.userAccountId, userAccounts.id))
      .where(eq(userAccounts.email, email));
    if (!patient) throw new Error(`No patient profile for ${email}. Sign up and finish the profile first.`);

    const [service] = await db.select().from(clinicalServices).where(eq(clinicalServices.code, 'gp-consultation'));
    const serviceId =
      service?.id ??
      (
        await db
          .insert(clinicalServices)
          .values({ code: 'gp-consultation', name: 'GP Consultation', description: 'Talk through a new health concern.', basePriceKobo: 6500 })
          .returning()
      )[0].id;

    const added: string[] = [];
    for (const consultation of CONSULTATIONS) {
      const reference = `${SEED_RX_PREFIX}${consultation.code}`;
      const [existing] = await db.select({ id: prescriptions.id }).from(prescriptions).where(eq(prescriptions.reference, reference));
      if (existing) continue;

      const providerId = await findOrCreateProvider(db, consultation.clinician);
      const occurredAt = daysAgo(consultation.daysAgo);
      await db.transaction(async (tx) => {
        const [slot] = await tx.insert(availabilitySlots).values({ providerId, startsAt: occurredAt, durationMinutes: 30, isBooked: true }).returning();
        const [appointment] = await tx
          .insert(appointments)
          .values({
            patientId: patient.id,
            providerId,
            clinicalServiceId: serviceId,
            availabilitySlotId: slot.id,
            consultationMode: 'video',
            status: 'confirmed',
            presentingConcern: consultation.presentingConcern,
            serviceCategory: consultation.serviceCategory,
            createdAt: daysAgo(consultation.daysAgo + 3),
          })
          .returning();
        const [encounter] = await tx.insert(encounters).values({ appointmentId: appointment.id, patientId: patient.id, providerId, occurredAt }).returning();
        const signedAt = new Date(occurredAt.getTime() + 2 * 60 * 60 * 1000);

        await tx.insert(clinicalNotes).values({ encounterId: encounter.id, authorProviderId: providerId, status: 'signed', body: consultation.note, signedAt, createdAt: occurredAt });
        await tx.insert(carePlans).values({
          encounterId: encounter.id,
          summary: consultation.carePlan.summary,
          followUpDueAt: new Date(Date.now() + consultation.carePlan.followUpInDays * DAY),
          createdAt: signedAt,
        });
        await tx.insert(prescriptions).values({ encounterId: encounter.id, prescribedByProviderId: providerId, reference, ...consultation.prescription, createdAt: signedAt });
        if (consultation.referral) {
          await tx.insert(referrals).values({
            encounterId: encounter.id,
            referredByProviderId: providerId,
            reference: `LC-REF-SEED${consultation.code}`,
            ...consultation.referral,
            createdAt: signedAt,
          });
        }
        if (consultation.result) {
          const [order] = await tx
            .insert(diagnosticOrders)
            .values({ encounterId: encounter.id, orderedByProviderId: providerId, testName: consultation.result.testName, createdAt: signedAt })
            .returning();
          const receivedAt = new Date(occurredAt.getTime() + 3 * DAY);
          await tx.insert(diagnosticResults).values({
            diagnosticOrderId: order.id,
            originatingProviderName: consultation.result.originatingProviderName,
            resultSummary: consultation.result.resultSummary,
            reviewStatus: 'reviewed',
            reviewedByProviderId: providerId,
            receivedAt,
            reviewedAt: new Date(receivedAt.getTime() + DAY),
          });
        }
      });
      added.push(`${consultation.serviceCategory} consultation`);
    }

    const [assessment] = await db
      .select({ id: menopauseAssessments.id })
      .from(menopauseAssessments)
      .where(and(eq(menopauseAssessments.patientId, patient.id), rawSql`${menopauseAssessments.symptoms}->>'seed' = 'true'`));
    if (!assessment) {
      const reviewerId = await findOrCreateProvider(db, MENOPAUSE_CLINICIAN);
      await db.insert(menopauseAssessments).values({
        patientId: patient.id,
        symptoms: { seed: true, hotFlushes: 'several times a day', nightSweats: true, sleep: 'broken most nights', mood: 'low at times' },
        hrtHistory: 'None',
        medicalHistory: 'No history of breast cancer, blood clots or liver disease.',
        currentMedications: 'None',
        goals: 'Sleep through the night and feel like myself at work again.',
        status: 'reviewed',
        reviewedByProviderId: reviewerId,
        clinicianFeedback:
          'We agreed to start HRT: an oestrogen patch twice a week with a nightly progesterone capsule. Keep a symptom diary and we will review how you are getting on in 3 months, or sooner if you have any concerns.',
        createdAt: daysAgo(14),
        updatedAt: daysAgo(9, 12),
      });
      added.push('menopause assessment');
    }

    console.log(added.length > 0 ? `Added for ${email}: ${added.join(', ')}` : `Mock records for ${email} are already there.`);
  } finally {
    await sql.end();
  }
}

type Db = ReturnType<typeof drizzle>;

async function findOrCreateProvider(db: Db, clinician: typeof CLINICIAN) {
  const [existing] = await db.select({ id: providers.id }).from(providers).where(eq(providers.displayName, clinician.displayName));
  if (existing) return existing.id;
  const [created] = await db
    .insert(providers)
    .values({ ...clinician, consultationModes: ['video', 'audio', 'in_person'], networkStatus: 'active' })
    .returning({ id: providers.id });
  return created.id;
}

/** Deletes every seeded record, children first, since the clinical tables don't cascade */
async function remove(db: Db) {
  const seeded = await db
    .select({ encounterId: prescriptions.encounterId })
    .from(prescriptions)
    .where(like(prescriptions.reference, `${SEED_RX_PREFIX}%`));
  const encounterIds = seeded.map((row) => row.encounterId);

  if (encounterIds.length > 0) {
    const seededEncounters = await db.select().from(encounters).where(inArray(encounters.id, encounterIds));
    const appointmentIds = seededEncounters.map((row) => row.appointmentId);
    const orders = await db.select({ id: diagnosticOrders.id }).from(diagnosticOrders).where(inArray(diagnosticOrders.encounterId, encounterIds));

    await db.transaction(async (tx) => {
      if (orders.length > 0) {
        await tx.delete(diagnosticResults).where(
          inArray(
            diagnosticResults.diagnosticOrderId,
            orders.map((order) => order.id),
          ),
        );
      }
      await tx.delete(diagnosticOrders).where(inArray(diagnosticOrders.encounterId, encounterIds));
      await tx.delete(referrals).where(inArray(referrals.encounterId, encounterIds));
      await tx.delete(prescriptions).where(inArray(prescriptions.encounterId, encounterIds));
      await tx.delete(carePlans).where(inArray(carePlans.encounterId, encounterIds));
      await tx.delete(clinicalNotes).where(inArray(clinicalNotes.encounterId, encounterIds));
      await tx.delete(documents).where(inArray(documents.encounterId, encounterIds));
      await tx.delete(encounters).where(inArray(encounters.id, encounterIds));
      const removedAppointments = await tx.delete(appointments).where(inArray(appointments.id, appointmentIds)).returning({ slotId: appointments.availabilitySlotId });
      if (removedAppointments.length > 0) {
        await tx.delete(availabilitySlots).where(
          inArray(
            availabilitySlots.id,
            removedAppointments.map((row) => row.slotId),
          ),
        );
      }
    });
  }
  const assessments = await db
    .delete(menopauseAssessments)
    .where(rawSql`${menopauseAssessments.symptoms}->>'seed' = 'true'`)
    .returning({ id: menopauseAssessments.id });
  console.log(`Removed ${encounterIds.length} seeded consultations and ${assessments.length} seeded menopause assessments.`);
}

main().catch((error: unknown) => {
  console.error('Seeding health records failed:', error);
  process.exit(1);
});
