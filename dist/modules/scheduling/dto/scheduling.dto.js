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
    get AvailabilityQueryDto () {
        return AvailabilityQueryDto;
    },
    get AvailabilityQuerySchema () {
        return AvailabilityQuerySchema;
    },
    get CreateSlotDto () {
        return CreateSlotDto;
    },
    get CreateSlotSchema () {
        return CreateSlotSchema;
    },
    get HoldSlotDto () {
        return HoldSlotDto;
    },
    get HoldSlotSchema () {
        return HoldSlotSchema;
    }
});
const _zoddto = require("../../../common/validation/zod-dto");
const _zod = require("zod");
const CreateSlotSchema = _zod.z.object({
    providerId: _zod.z.uuid(),
    startsAt: _zod.z.iso.datetime(),
    durationMinutes: _zod.z.number().int().positive().max(240).default(30),
    /** For an in-clinic time: the clinic it's at. Left out for an online time. */ clinicId: _zod.z.uuid().optional()
});
let CreateSlotDto = class CreateSlotDto extends (0, _zoddto.createZodDto)(CreateSlotSchema) {
};
const HoldSlotSchema = _zod.z.object({
    slotId: _zod.z.uuid()
});
let HoldSlotDto = class HoldSlotDto extends (0, _zoddto.createZodDto)(HoldSlotSchema) {
};
const AvailabilityQuerySchema = _zod.z.object({
    /** Times at this clinic. Without it, only the clinician's online times are listed. */ clinicId: _zod.z.uuid().optional()
});
let AvailabilityQueryDto = class AvailabilityQueryDto extends (0, _zoddto.createZodDto)(AvailabilityQuerySchema) {
};

//# sourceMappingURL=scheduling.dto.js.map