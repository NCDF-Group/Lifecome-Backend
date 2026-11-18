import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { DRIZZLE, type Database } from '../../db/client';
import { patientPreferences } from '../../db/schema';
import { PatientService } from '../patient/patient.service';
import type { PatchMyPreferencesDto } from './dto/patient-preferences.dto';

export interface PatientPreferences {
  appointmentReminders: boolean;
  teamMessages: boolean;
  orderUpdates: boolean;
  policyUpdates: boolean;
  personalisedSuggestions: boolean;
  productUpdates: boolean;
}

/** The kinds of update a patient can switch off (Profile > Notifications). */
export type UpdateCategory = 'appointmentReminders' | 'teamMessages' | 'orderUpdates' | 'policyUpdates';

/** Service updates are on until the patient turns them off; optional uses of their data are opt-in. */
export const DEFAULT_PREFERENCES: PatientPreferences = {
  appointmentReminders: true,
  teamMessages: true,
  orderUpdates: true,
  policyUpdates: true,
  personalisedSuggestions: false,
  productUpdates: false,
};

const toPreferences = (row: typeof patientPreferences.$inferSelect | undefined): PatientPreferences =>
  row
    ? {
        appointmentReminders: row.appointmentReminders,
        teamMessages: row.teamMessages,
        orderUpdates: row.orderUpdates,
        policyUpdates: row.policyUpdates,
        personalisedSuggestions: row.personalisedSuggestions,
        productUpdates: row.productUpdates,
      }
    : { ...DEFAULT_PREFERENCES };

@Injectable()
export class PatientPreferencesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly patients: PatientService,
  ) {}

  async forPatient(patientId: string): Promise<PatientPreferences> {
    const [row] = await this.db.select().from(patientPreferences).where(eq(patientPreferences.patientId, patientId));
    return toPreferences(row);
  }

  async allows(patientId: string, category: UpdateCategory): Promise<boolean> {
    return (await this.forPatient(patientId))[category];
  }

  /** Before the profile exists there's nothing to send, so the defaults are shown. */
  async getMine(accountId: string): Promise<PatientPreferences> {
    const patient = await this.patients.getByUserAccountId(accountId);
    return patient ? this.forPatient(patient.id) : { ...DEFAULT_PREFERENCES };
  }

  async updateMine(accountId: string, input: PatchMyPreferencesDto): Promise<PatientPreferences> {
    const patient = await this.patients.requireProfile(accountId);
    const now = new Date();
    const [row] = await this.db
      .insert(patientPreferences)
      .values({ ...DEFAULT_PREFERENCES, ...input, patientId: patient.id, updatedAt: now })
      .onConflictDoUpdate({ target: patientPreferences.patientId, set: { ...input, updatedAt: now } })
      .returning();
    return toPreferences(row);
  }
}
