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
    get AmendClinicalNoteDto () {
        return AmendClinicalNoteDto;
    },
    get AmendClinicalNoteSchema () {
        return AmendClinicalNoteSchema;
    },
    get CreateCarePlanDto () {
        return CreateCarePlanDto;
    },
    get CreateCarePlanSchema () {
        return CreateCarePlanSchema;
    },
    get CreateClinicalNoteDto () {
        return CreateClinicalNoteDto;
    },
    get CreateClinicalNoteSchema () {
        return CreateClinicalNoteSchema;
    },
    get CreateDiagnosticOrderDto () {
        return CreateDiagnosticOrderDto;
    },
    get CreateDiagnosticOrderSchema () {
        return CreateDiagnosticOrderSchema;
    },
    get CreateDiagnosticResultDto () {
        return CreateDiagnosticResultDto;
    },
    get CreateDiagnosticResultSchema () {
        return CreateDiagnosticResultSchema;
    },
    get CreateEncounterDto () {
        return CreateEncounterDto;
    },
    get CreateEncounterSchema () {
        return CreateEncounterSchema;
    },
    get CreatePrescriptionDto () {
        return CreatePrescriptionDto;
    },
    get CreatePrescriptionSchema () {
        return CreatePrescriptionSchema;
    },
    get CreateReferralDto () {
        return CreateReferralDto;
    },
    get CreateReferralSchema () {
        return CreateReferralSchema;
    },
    get PRESCRIPTION_STATUSES () {
        return PRESCRIPTION_STATUSES;
    },
    get REFERRAL_STATUSES () {
        return REFERRAL_STATUSES;
    },
    get ReviewDiagnosticResultDto () {
        return ReviewDiagnosticResultDto;
    },
    get ReviewDiagnosticResultSchema () {
        return ReviewDiagnosticResultSchema;
    },
    get SignClinicalNoteDto () {
        return SignClinicalNoteDto;
    },
    get SignClinicalNoteSchema () {
        return SignClinicalNoteSchema;
    },
    get UpdatePrescriptionDto () {
        return UpdatePrescriptionDto;
    },
    get UpdatePrescriptionSchema () {
        return UpdatePrescriptionSchema;
    },
    get UpdateReferralDto () {
        return UpdateReferralDto;
    },
    get UpdateReferralSchema () {
        return UpdateReferralSchema;
    }
});
const _zoddto = require("../../../common/validation/zod-dto");
const _zod = require("zod");
const CreateEncounterSchema = _zod.z.object({
    appointmentId: _zod.z.uuid(),
    patientId: _zod.z.uuid(),
    providerId: _zod.z.uuid()
});
let CreateEncounterDto = class CreateEncounterDto extends (0, _zoddto.createZodDto)(CreateEncounterSchema) {
};
const CreateClinicalNoteSchema = _zod.z.object({
    authorProviderId: _zod.z.uuid(),
    body: _zod.z.string().min(1).max(20_000)
});
let CreateClinicalNoteDto = class CreateClinicalNoteDto extends (0, _zoddto.createZodDto)(CreateClinicalNoteSchema) {
};
const SignClinicalNoteSchema = _zod.z.object({
    authorProviderId: _zod.z.uuid()
});
let SignClinicalNoteDto = class SignClinicalNoteDto extends (0, _zoddto.createZodDto)(SignClinicalNoteSchema) {
};
const AmendClinicalNoteSchema = _zod.z.object({
    authorProviderId: _zod.z.uuid(),
    body: _zod.z.string().min(1).max(20_000)
});
let AmendClinicalNoteDto = class AmendClinicalNoteDto extends (0, _zoddto.createZodDto)(AmendClinicalNoteSchema) {
};
const CreateCarePlanSchema = _zod.z.object({
    summary: _zod.z.string().min(1).max(10_000),
    followUpDueAt: _zod.z.iso.datetime().optional()
});
let CreateCarePlanDto = class CreateCarePlanDto extends (0, _zoddto.createZodDto)(CreateCarePlanSchema) {
};
const PRESCRIPTION_STATUSES = [
    'issued',
    'sent_to_pharmacy',
    'dispensed',
    'cancelled'
];
const REFERRAL_STATUSES = [
    'sent',
    'accepted',
    'appointment_arranged',
    'completed',
    'declined'
];
const CreatePrescriptionSchema = _zod.z.object({
    prescribedByProviderId: _zod.z.uuid(),
    medicationName: _zod.z.string().min(1).max(300),
    instructions: _zod.z.string().min(1).max(2000),
    pharmacy: _zod.z.string().trim().min(1).max(300).optional()
});
let CreatePrescriptionDto = class CreatePrescriptionDto extends (0, _zoddto.createZodDto)(CreatePrescriptionSchema) {
};
const UpdatePrescriptionSchema = _zod.z.object({
    status: _zod.z.enum(PRESCRIPTION_STATUSES).optional(),
    pharmacy: _zod.z.string().trim().min(1).max(300).nullable().optional()
}).refine((body)=>Object.values(body).some((value)=>value !== undefined), 'Nothing to update.');
let UpdatePrescriptionDto = class UpdatePrescriptionDto extends (0, _zoddto.createZodDto)(UpdatePrescriptionSchema) {
};
const CreateReferralSchema = _zod.z.object({
    referredByProviderId: _zod.z.uuid(),
    reason: _zod.z.string().min(1).max(2000),
    referredToDescription: _zod.z.string().min(1).max(500),
    specialty: _zod.z.string().trim().min(1).max(200).optional(),
    nextStep: _zod.z.string().trim().min(1).max(1000).optional()
});
let CreateReferralDto = class CreateReferralDto extends (0, _zoddto.createZodDto)(CreateReferralSchema) {
};
const UpdateReferralSchema = _zod.z.object({
    status: _zod.z.enum(REFERRAL_STATUSES).optional(),
    nextStep: _zod.z.string().trim().min(1).max(1000).nullable().optional()
}).refine((body)=>Object.values(body).some((value)=>value !== undefined), 'Nothing to update.');
let UpdateReferralDto = class UpdateReferralDto extends (0, _zoddto.createZodDto)(UpdateReferralSchema) {
};
const CreateDiagnosticOrderSchema = _zod.z.object({
    orderedByProviderId: _zod.z.uuid(),
    testName: _zod.z.string().min(1).max(300)
});
let CreateDiagnosticOrderDto = class CreateDiagnosticOrderDto extends (0, _zoddto.createZodDto)(CreateDiagnosticOrderSchema) {
};
const CreateDiagnosticResultSchema = _zod.z.object({
    originatingProviderName: _zod.z.string().min(1).max(300),
    resultSummary: _zod.z.string().max(10_000).optional()
});
let CreateDiagnosticResultDto = class CreateDiagnosticResultDto extends (0, _zoddto.createZodDto)(CreateDiagnosticResultSchema) {
};
const ReviewDiagnosticResultSchema = _zod.z.object({
    reviewedByProviderId: _zod.z.uuid()
});
let ReviewDiagnosticResultDto = class ReviewDiagnosticResultDto extends (0, _zoddto.createZodDto)(ReviewDiagnosticResultSchema) {
};

//# sourceMappingURL=clinical-records.dto.js.map