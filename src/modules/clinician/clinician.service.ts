import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, getTableColumns, gt, gte, ilike, lt, or, sql, ne } from 'drizzle-orm';

import { paginate, type PaginatedResult } from '../../common/dto/pagination.dto';
import { AppException, NotFoundAppException } from '../../common/errors/app-exception';
import { DRIZZLE, type Database } from '../../db/client';
import {
  appointments,
  availabilitySlots,
  clinicalServices,
  operatingClinics,
  patientPractitioners,
  patients,
  providers,
  staffAccounts,
  userAccounts,
} from '../../db/schema';
import type {
  ClinicianAppointmentsQueryDto,
  ClinicianCreateSlotDto,
  ClinicianCreateSlotsDto,
  ClinicianPatientsQueryDto,
} from './dto/clinician.dto';

const MINUTE_MS = 60_000;

export type ClinicianAppointmentRow = typeof appointments.$inferSelect & {
  patientName: string;
  serviceName: string;
  startsAt: Date;
  durationMinutes: number;
};

/**
 * The doctor-facing workspace (`/clinician/*`). Everything here is scoped to the provider profile the
 * signed-in clinician account is linked to - looked up from the database on every call rather than
 * trusted from the JWT, so unlinking an account takes effect immediately. A clinician can never name
 * another provider: there is no providerId parameter anywhere in this service.
 */
@Injectable()
export class ClinicianService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  /** The provider profile for this staff account, or a 403 if the account isn't linked to one. */
  private async providerIdFor(staffId: string): Promise<string> {
    const [account] = await this.db
      .select({ providerId: staffAccounts.providerId, status: staffAccounts.status })
      .from(staffAccounts)
      .where(eq(staffAccounts.id, staffId));
    if (!account || account.status !== 'active' || !account.providerId) {
      throw new AppException('CLINICIAN_NOT_LINKED', 'Your account is not linked to a provider profile. Ask an administrator.', HttpStatus.FORBIDDEN);
    }
    return account.providerId;
  }

  async me(staffId: string) {
    const providerId = await this.providerIdFor(staffId);
    const [provider] = await this.db.select().from(providers).where(eq(providers.id, providerId));
    if (!provider) throw new NotFoundAppException('Provider');
    return { provider };
  }

  async listAppointments(staffId: string, query: ClinicianAppointmentsQueryDto): Promise<PaginatedResult<ClinicianAppointmentRow>> {
    const providerId = await this.providerIdFor(staffId);
    const now = new Date();

    const conditions = [eq(appointments.providerId, providerId)];
    // A booking still waiting to be paid for only holds its time, so it isn't listed unless asked for
    if (query.status) conditions.push(eq(appointments.status, query.status));
    else conditions.push(ne(appointments.status, 'slot_held'));
    if (query.scope === 'upcoming') conditions.push(gte(availabilitySlots.startsAt, now));
    if (query.scope === 'past') conditions.push(lt(availabilitySlots.startsAt, now));
    const where = and(...conditions);

    const [{ total }] = await this.db
      .select({ total: count() })
      .from(appointments)
      .innerJoin(availabilitySlots, eq(appointments.availabilitySlotId, availabilitySlots.id))
      .where(where);

    const items = await this.db
      .select({
        ...getTableColumns(appointments),
        patientName: sql<string>`${patients.firstName} || ' ' || ${patients.lastName}`,
        serviceName: clinicalServices.name,
        startsAt: availabilitySlots.startsAt,
        durationMinutes: availabilitySlots.durationMinutes,
      })
      .from(appointments)
      .innerJoin(availabilitySlots, eq(appointments.availabilitySlotId, availabilitySlots.id))
      .innerJoin(patients, eq(appointments.patientId, patients.id))
      .innerJoin(clinicalServices, eq(appointments.clinicalServiceId, clinicalServices.id))
      .where(where)
      .orderBy(query.scope === 'past' ? desc(availabilitySlots.startsAt) : asc(availabilitySlots.startsAt))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);

    return paginate(items, total, query.page, query.pageSize);
  }

  /** One of this clinician's own appointments, with the patient's basics and the intake answers. */
  async getAppointment(staffId: string, appointmentId: string) {
    const providerId = await this.providerIdFor(staffId);
    const [row] = await this.db
      .select({
        ...getTableColumns(appointments),
        startsAt: availabilitySlots.startsAt,
        durationMinutes: availabilitySlots.durationMinutes,
        serviceName: clinicalServices.name,
        patient: {
          id: patients.id,
          firstName: patients.firstName,
          lastName: patients.lastName,
          dateOfBirth: patients.dateOfBirth,
          sex: patients.sex,
          city: patients.city,
          state: patients.state,
        },
      })
      .from(appointments)
      .innerJoin(availabilitySlots, eq(appointments.availabilitySlotId, availabilitySlots.id))
      .innerJoin(patients, eq(appointments.patientId, patients.id))
      .innerJoin(clinicalServices, eq(appointments.clinicalServiceId, clinicalServices.id))
      // Someone else's appointment is indistinguishable from one that doesn't exist.
      .where(and(eq(appointments.id, appointmentId), eq(appointments.providerId, providerId)));
    if (!row) throw new NotFoundAppException('Appointment');
    return row;
  }

  async listSlots(staffId: string) {
    const providerId = await this.providerIdFor(staffId);
    return this.db
      .select({ ...getTableColumns(availabilitySlots), clinicName: operatingClinics.name })
      .from(availabilitySlots)
      .leftJoin(operatingClinics, eq(availabilitySlots.clinicId, operatingClinics.id))
      .where(and(eq(availabilitySlots.providerId, providerId), gte(availabilitySlots.startsAt, new Date())))
      .orderBy(asc(availabilitySlots.startsAt));
  }

  async createSlot(staffId: string, input: ClinicianCreateSlotDto) {
    const [slot] = await this.createSlots(staffId, { ...input, startsAt: [input.startsAt] });
    return slot;
  }

  /**
   * Adds bookable times. All or nothing: a time in the past, two times that overlap each other, or a
   * time overlapping one already offered refuses the whole set, so nothing is half-saved.
   */
  async createSlots(staffId: string, input: ClinicianCreateSlotsDto) {
    const providerId = await this.providerIdFor(staffId);
    if (input.clinicId) await this.requireActiveClinic(input.clinicId);

    const durationMs = input.durationMinutes * MINUTE_MS;
    const starts = [...new Set(input.startsAt)].map((value) => new Date(value)).sort((a, b) => a.getTime() - b.getTime());
    if (starts[0].getTime() <= Date.now()) {
      throw new AppException('SLOT_IN_PAST', 'Choose a time in the future.', HttpStatus.BAD_REQUEST);
    }
    for (let index = 1; index < starts.length; index += 1) {
      if (starts[index].getTime() < starts[index - 1].getTime() + durationMs) {
        throw new AppException('SLOT_OVERLAP', 'These times overlap each other.', HttpStatus.BAD_REQUEST);
      }
    }

    // Times already offered that could overlap: slots are at most 4 hours long
    const lastEnd = new Date(starts[starts.length - 1].getTime() + durationMs);
    const existing = await this.db
      .select({ startsAt: availabilitySlots.startsAt, durationMinutes: availabilitySlots.durationMinutes })
      .from(availabilitySlots)
      .where(
        and(
          eq(availabilitySlots.providerId, providerId),
          lt(availabilitySlots.startsAt, lastEnd),
          gt(availabilitySlots.startsAt, new Date(starts[0].getTime() - 240 * MINUTE_MS)),
        ),
      );
    const clash = starts.some((start) =>
      existing.some((slot) => {
        const slotEnd = slot.startsAt.getTime() + slot.durationMinutes * MINUTE_MS;
        return start.getTime() < slotEnd && slot.startsAt.getTime() < start.getTime() + durationMs;
      }),
    );
    if (clash) {
      throw new AppException(
        'SLOT_OVERLAP',
        'One of these times overlaps a time you already offer. Remove it or choose another time.',
        HttpStatus.CONFLICT,
      );
    }

    return this.db
      .insert(availabilitySlots)
      .values(starts.map((startsAt) => ({ providerId, startsAt, durationMinutes: input.durationMinutes, clinicId: input.clinicId ?? null })))
      .returning();
  }

  /** The clinics a clinician can offer in-person times at. */
  async listClinics(staffId: string) {
    await this.providerIdFor(staffId);
    return this.db
      .select({
        id: operatingClinics.id,
        name: operatingClinics.name,
        city: operatingClinics.city,
        address: operatingClinics.address,
        postcode: operatingClinics.postcode,
      })
      .from(operatingClinics)
      .where(eq(operatingClinics.isActive, true))
      .orderBy(asc(operatingClinics.name));
  }

  /** The patients an administrator has assigned to this clinician. */
  async listPatients(staffId: string, query: ClinicianPatientsQueryDto) {
    const providerId = await this.providerIdFor(staffId);
    const conditions = [eq(patientPractitioners.providerId, providerId)];
    if (query.search) {
      const term = `%${query.search}%`;
      const match = or(ilike(patients.firstName, term), ilike(patients.lastName, term), ilike(userAccounts.email, term));
      if (match) conditions.push(match);
    }
    const where = and(...conditions);

    const [{ total }] = await this.db
      .select({ total: count() })
      .from(patientPractitioners)
      .innerJoin(patients, eq(patientPractitioners.patientId, patients.id))
      .innerJoin(userAccounts, eq(patients.userAccountId, userAccounts.id))
      .where(where);
    const items = await this.db
      .select({
        id: patients.id,
        firstName: patients.firstName,
        lastName: patients.lastName,
        dateOfBirth: patients.dateOfBirth,
        sex: patients.sex,
        city: patients.city,
        email: userAccounts.email,
        phoneNumber: userAccounts.phoneNumber,
        assignedAt: patientPractitioners.assignedAt,
      })
      .from(patientPractitioners)
      .innerJoin(patients, eq(patientPractitioners.patientId, patients.id))
      .innerJoin(userAccounts, eq(patients.userAccountId, userAccounts.id))
      .where(where)
      .orderBy(asc(patients.firstName), asc(patients.lastName))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);
    return paginate(items, total, query.page, query.pageSize);
  }

  private async requireActiveClinic(clinicId: string): Promise<void> {
    const [clinic] = await this.db
      .select({ id: operatingClinics.id })
      .from(operatingClinics)
      .where(and(eq(operatingClinics.id, clinicId), eq(operatingClinics.isActive, true)));
    if (!clinic) throw new NotFoundAppException('Clinic');
  }

  /** Only a clinician's own, still-unbooked slots can be removed. */
  async deleteSlot(staffId: string, slotId: string): Promise<void> {
    const providerId = await this.providerIdFor(staffId);
    const [slot] = await this.db
      .select()
      .from(availabilitySlots)
      .where(and(eq(availabilitySlots.id, slotId), eq(availabilitySlots.providerId, providerId)));
    if (!slot) throw new NotFoundAppException('Availability slot');
    if (slot.isBooked) {
      throw new AppException('SLOT_BOOKED', 'This time is already booked and cannot be removed.', HttpStatus.CONFLICT);
    }
    // Referenced by an appointment held but not yet confirmed? Deleting would orphan it.
    const [held] = await this.db
      .select({ id: appointments.id })
      .from(appointments)
      .where(and(eq(appointments.availabilitySlotId, slotId), eq(appointments.status, 'slot_held')));
    if (held) throw new AppException('SLOT_HELD', 'A patient is booking this time right now.', HttpStatus.CONFLICT);
    await this.db.delete(availabilitySlots).where(eq(availabilitySlots.id, slotId));
  }
}
