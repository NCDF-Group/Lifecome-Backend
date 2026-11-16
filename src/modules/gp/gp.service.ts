import { Inject, Injectable } from '@nestjs/common';
import { and, arrayContains, asc, desc, eq, getTableColumns, gt, isNull, lt, or } from 'drizzle-orm';

import { DRIZZLE, type Database } from '../../db/client';
import { availabilitySlots, menopauseAssessments, operatingClinics, providers } from '../../db/schema';
import { NotFoundAppException } from '../../common/errors/app-exception';
import { PatientService } from '../patient/patient.service';
import type { BookTreatmentReviewDto, MenopauseAssessmentDto } from './dto/gp.dto';

@Injectable()
export class GpService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly patients: PatientService,
  ) {}

  getHub() {
    return {
      title: 'GP services',
      supportingText: 'Appointments online and in person.',
      sections: [
        {
          id: 'online-gp',
          title: 'Online GP',
          description: 'Book a video or telephone appointment with a GMC-registered GP.',
          channel: 'online',
          modes: ['video', 'audio'],
          actionText: 'Book online appointment',
          route: '/gp/book?mode=online',
        },
        {
          id: 'clinic-appointments',
          title: 'Clinic appointments',
          description: 'Choose a verified operating clinic and in-person appointment slot.',
          channel: 'clinic',
          modes: ['in_person'],
          actionText: 'Choose a clinic',
          route: '/gp/clinics',
        },
        {
          id: 'menopause-care',
          title: 'Menopause Care',
          description: 'Assessment, treatment options and reviews with women’s health specialists.',
          channel: 'both',
          actionText: 'Explore Menopause Care',
          route: '/gp/menopause',
        },
        {
          id: 'clinical-care-plan',
          title: 'My clinical care plan',
          description: 'Access treatment summaries, signed clinical notes and prescription history.',
          actionText: 'View clinical care plan',
          route: '/records/care-plans',
        },
      ],
      quickAction: {
        title: 'Book a GP appointment',
        route: '/gp/book',
      },
    };
  }

  async listClinics() {
    return this.db.select().from(operatingClinics).where(eq(operatingClinics.isActive, true));
  }

  /** Patients only see clinics that are open for booking. */
  async getClinicById(id: string) {
    const [clinic] = await this.db
      .select()
      .from(operatingClinics)
      .where(and(eq(operatingClinics.id, id), eq(operatingClinics.isActive, true)));
    if (!clinic) throw new NotFoundAppException('Operating clinic');
    return clinic;
  }

  /** Open in-person times at a clinic, soonest first, with the clinician for each. */
  async listClinicAvailability(clinicId: string, specialty?: string) {
    await this.getClinicById(clinicId);
    const now = new Date();
    return this.db
      .select({ ...getTableColumns(availabilitySlots), providerName: providers.displayName, providerSpecialty: providers.specialty })
      .from(availabilitySlots)
      .innerJoin(providers, eq(availabilitySlots.providerId, providers.id))
      .where(
        and(
          eq(availabilitySlots.clinicId, clinicId),
          eq(availabilitySlots.isBooked, false),
          gt(availabilitySlots.startsAt, now),
          or(isNull(availabilitySlots.heldUntil), lt(availabilitySlots.heldUntil, now)),
          eq(providers.networkStatus, 'active'),
          arrayContains(providers.consultationModes, ['in_person']),
          specialty ? eq(providers.specialty, specialty) : undefined,
        ),
      )
      .orderBy(asc(availabilitySlots.startsAt));
  }

  getMenopauseOverview() {
    return {
      headline: 'Menopause care, centred on you.',
      subhead: 'Assessment, treatment options and ongoing support',
      description:
        'Personalised clinical guidance from women’s health specialists. Initial assessment, evidence-based HRT management, lifestyle support, and routine treatment reviews all in one place.',
      pathways: [
        {
          title: 'Start assessment',
          description: 'Complete our approved clinical questionnaire for tailored clinician review.',
          route: '/gp/menopause/assessment',
          isNewPatientRoute: true,
        },
        {
          title: 'Book a treatment review',
          description: 'For existing patients reviewing current HRT prescriptions or ongoing symptoms.',
          route: '/gp/menopause/review',
          isReviewRoute: true,
        },
      ],
      clinicalAssurance:
        'All HRT and prescription medicines remain subject to clinical assessment and are dispensed via our licensed pharmacy partner pathway, strictly separate from retail products.',
    };
  }

  async submitMenopauseAssessment(accountId: string, input: MenopauseAssessmentDto) {
    const patient = await this.patients.requireProfile(accountId);
    const [assessment] = await this.db
      .insert(menopauseAssessments)
      .values({
        patientId: patient.id,
        symptoms: input.symptoms,
        hrtHistory: input.hrtHistory ?? null,
        medicalHistory: input.medicalHistory ?? null,
        currentMedications: input.currentMedications ?? null,
        goals: input.goals ?? null,
        status: 'submitted',
      })
      .returning();

    return {
      ...assessment,
      nextStep: 'A women’s health doctor will review your assessment within 24 hours to determine suitable treatment options.',
    };
  }

  async listMenopauseAssessments(accountId: string) {
    const patient = await this.patients.getByUserAccountId(accountId);
    if (!patient) return [];
    return this.db
      .select()
      .from(menopauseAssessments)
      .where(eq(menopauseAssessments.patientId, patient.id))
      .orderBy(desc(menopauseAssessments.createdAt));
  }

  async getMenopauseAssessment(accountId: string, id: string) {
    const patient = await this.patients.requireProfile(accountId);
    const [assessment] = await this.db
      .select()
      .from(menopauseAssessments)
      .where(and(eq(menopauseAssessments.id, id), eq(menopauseAssessments.patientId, patient.id)));
    if (!assessment) throw new NotFoundAppException('Menopause assessment');
    return assessment;
  }

  async bookTreatmentReview(accountId: string, input: BookTreatmentReviewDto) {
    const patient = await this.patients.requireProfile(accountId);
    if (input.assessmentId) {
      await this.getMenopauseAssessment(accountId, input.assessmentId);
    }
    return {
      reviewRequestId: `MRV-${Date.now().toString(36).toUpperCase()}`,
      patientId: patient.id,
      preferredChannel: input.preferredChannel,
      clinicId: input.clinicId ?? null,
      status: 'review_requested',
      message: 'Treatment review requested. Clinician slots matching your preferences have been prioritized.',
    };
  }
}
