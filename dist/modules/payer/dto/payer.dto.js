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
    get CreateCoveragePlanDto () {
        return CreateCoveragePlanDto;
    },
    get CreateCoveragePlanSchema () {
        return CreateCoveragePlanSchema;
    },
    get CreatePayerDto () {
        return CreatePayerDto;
    },
    get CreatePayerSchema () {
        return CreatePayerSchema;
    },
    get UpdatePayerDto () {
        return UpdatePayerDto;
    },
    get UpdatePayerSchema () {
        return UpdatePayerSchema;
    },
    get VerifyMembershipDto () {
        return VerifyMembershipDto;
    },
    get VerifyMembershipSchema () {
        return VerifyMembershipSchema;
    }
});
const _zoddto = require("../../../common/validation/zod-dto");
const _zod = require("zod");
const VerifyMembershipSchema = _zod.z.object({
    payerCode: _zod.z.string().min(1),
    memberId: _zod.z.string().min(1)
});
let VerifyMembershipDto = class VerifyMembershipDto extends (0, _zoddto.createZodDto)(VerifyMembershipSchema) {
};
// --- Staff (admin/payers) ---
const PAYER_INTEGRATION_MODES = [
    'realtime_api',
    'secure_batch_file',
    'operations_portal'
];
const CreatePayerSchema = _zod.z.object({
    code: _zod.z.string().trim().min(2).max(50).regex(/^[A-Z0-9_]+$/, 'Use capital letters, digits and underscores, e.g. LIFECOME_HMO.'),
    name: _zod.z.string().trim().min(1).max(200),
    integrationMode: _zod.z.enum(PAYER_INTEGRATION_MODES),
    displayOrder: _zod.z.number().int().min(0).max(10_000).optional()
});
let CreatePayerDto = class CreatePayerDto extends (0, _zoddto.createZodDto)(CreatePayerSchema) {
};
const UpdatePayerSchema = _zod.z.object({
    name: _zod.z.string().trim().min(1).max(200).optional(),
    integrationMode: _zod.z.enum(PAYER_INTEGRATION_MODES).optional(),
    displayOrder: _zod.z.number().int().min(0).max(10_000).optional(),
    isLive: _zod.z.boolean().optional()
}).refine((body)=>Object.values(body).some((value)=>value !== undefined), 'Nothing to update.');
let UpdatePayerDto = class UpdatePayerDto extends (0, _zoddto.createZodDto)(UpdatePayerSchema) {
};
const CreateCoveragePlanSchema = _zod.z.object({
    planCode: _zod.z.string().trim().min(1).max(50),
    name: _zod.z.string().trim().min(1).max(200),
    benefitRules: _zod.z.record(_zod.z.string(), _zod.z.unknown()).optional(),
    effectiveFrom: _zod.z.string().date().optional(),
    effectiveTo: _zod.z.string().date().optional()
}).refine((body)=>!body.effectiveFrom || !body.effectiveTo || body.effectiveFrom <= body.effectiveTo, {
    message: 'The plan must start before it ends.',
    path: [
        'effectiveTo'
    ]
});
let CreateCoveragePlanDto = class CreateCoveragePlanDto extends (0, _zoddto.createZodDto)(CreateCoveragePlanSchema) {
};

//# sourceMappingURL=payer.dto.js.map