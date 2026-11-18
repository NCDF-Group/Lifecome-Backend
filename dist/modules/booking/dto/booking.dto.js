"use strict";
Object.defineProperty(exports, "__esModule", {
    value: true
});
function _export(target, all) {
    for(var name in all)Object.defineProperty(target, name, {
        enumerable: true,
        get: Object.getOwnPropertyDescriptor(all, name).get
    });
}
_export(exports, {
    get BookingStatusSchema () {
        return BookingStatusSchema;
    },
    get CreateAppointmentDto () {
        return CreateAppointmentDto;
    },
    get CreateAppointmentSchema () {
        return CreateAppointmentSchema;
    },
    get CreateMyAppointmentDto () {
        return CreateMyAppointmentDto;
    },
    get CreateMyAppointmentSchema () {
        return CreateMyAppointmentSchema;
    },
    get ListAppointmentsQueryDto () {
        return ListAppointmentsQueryDto;
    },
    get ListAppointmentsQuerySchema () {
        return ListAppointmentsQuerySchema;
    },
    get RescheduleAppointmentDto () {
        return RescheduleAppointmentDto;
    },
    get RescheduleAppointmentSchema () {
        return RescheduleAppointmentSchema;
    }
});
const _zoddto = require("../../../common/validation/zod-dto");
const _paginationdto = require("../../../common/dto/pagination.dto");
const _zod = require("zod");
const BookingStatusSchema = _zod.z.enum([
    'slot_held',
    'confirmed',
    'rescheduled',
    'cancelled',
    'doctor_unavailable',
    'patient_no_show'
]);
const ListAppointmentsQuerySchema = _paginationdto.PaginationQuerySchema.extend({
    status: BookingStatusSchema.optional(),
    patientId: _zod.z.uuid().optional(),
    providerId: _zod.z.uuid().optional()
});
let ListAppointmentsQueryDto = class ListAppointmentsQueryDto extends (0, _zoddto.createZodDto)(ListAppointmentsQuerySchema) {
};
const CreateAppointmentSchema = _zod.z.object({
    patientId: _zod.z.uuid(),
    providerId: _zod.z.uuid(),
    clinicalServiceId: _zod.z.uuid(),
    availabilitySlotId: _zod.z.uuid(),
    consultationMode: _zod.z.enum([
        'video',
        'audio',
        'in_person'
    ]).default('video'),
    presentingConcern: _zod.z.string().max(2000).optional(),
    fundingRoute: _zod.z.enum([
        'pay_per_visit',
        'lifecome_benefits',
        'workplace',
        'membership'
    ]).default('pay_per_visit'),
    /** In-person visits only. */ locationCity: _zod.z.string().max(100).optional(),
    clinicName: _zod.z.string().max(200).optional(),
    clinicAddress: _zod.z.string().max(300).optional(),
    arrivalInstructions: _zod.z.string().max(1000).optional(),
    serviceCategory: _zod.z.enum([
        'gp',
        'menopause',
        'care',
        'wellbeing'
    ]).default('gp'),
    intake: _zod.z.object({
        reason: _zod.z.string().max(2000).optional(),
        medicinesAndAllergies: _zod.z.string().max(2000).optional(),
        accessibilitySupport: _zod.z.string().max(1000).optional(),
        callbackNumber: _zod.z.string().max(40).optional(),
        patientLocation: _zod.z.string().max(500).optional(),
        understoodRemoteLimits: _zod.z.boolean().optional()
    }).optional()
});
let CreateAppointmentDto = class CreateAppointmentDto extends (0, _zoddto.createZodDto)(CreateAppointmentSchema) {
};
const CreateMyAppointmentSchema = CreateAppointmentSchema.omit({
    patientId: true
}).extend({
    /** In-clinic visits: the clinic the patient chose, checked against the time's clinic. */ clinicId: _zod.z.uuid().optional()
});
let CreateMyAppointmentDto = class CreateMyAppointmentDto extends (0, _zoddto.createZodDto)(CreateMyAppointmentSchema) {
};
const RescheduleAppointmentSchema = _zod.z.object({
    newAvailabilitySlotId: _zod.z.uuid()
});
let RescheduleAppointmentDto = class RescheduleAppointmentDto extends (0, _zoddto.createZodDto)(RescheduleAppointmentSchema) {
};

//# sourceMappingURL=booking.dto.js.map