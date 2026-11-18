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
    get ConfirmPasswordResetDto () {
        return ConfirmPasswordResetDto;
    },
    get ConfirmPasswordResetSchema () {
        return ConfirmPasswordResetSchema;
    },
    get PatientLoginDto () {
        return PatientLoginDto;
    },
    get PatientLoginSchema () {
        return PatientLoginSchema;
    },
    get RegisterDto () {
        return RegisterDto;
    },
    get RegisterSchema () {
        return RegisterSchema;
    },
    get RequestOtpDto () {
        return RequestOtpDto;
    },
    get RequestOtpSchema () {
        return RequestOtpSchema;
    },
    get RequestPasswordResetDto () {
        return RequestPasswordResetDto;
    },
    get RequestPasswordResetSchema () {
        return RequestPasswordResetSchema;
    },
    get VerifyOtpDto () {
        return VerifyOtpDto;
    },
    get VerifyOtpSchema () {
        return VerifyOtpSchema;
    },
    get VerifyPasswordResetCodeDto () {
        return VerifyPasswordResetCodeDto;
    },
    get VerifyPasswordResetCodeSchema () {
        return VerifyPasswordResetCodeSchema;
    }
});
const _zoddto = require("../../../common/validation/zod-dto");
const _zod = require("zod");
const _ukphone = require("../../../common/validation/uk-phone");
const RegisterSchema = _zod.z.object({
    email: _zod.z.email(),
    firstName: _zod.z.string().min(1).max(100).optional(),
    lastName: _zod.z.string().min(1).max(100).optional(),
    /** A UK mobile number, stored as +447XXXXXXXXX. A patient contact number; verification uses email. */ phoneNumber: _ukphone.UkMobileSchema.optional(),
    password: _zod.z.string().min(8).max(200)
});
let RegisterDto = class RegisterDto extends (0, _zoddto.createZodDto)(RegisterSchema) {
};
const VerifyOtpSchema = _zod.z.object({
    userAccountId: _zod.z.uuid(),
    code: _zod.z.string().length(6)
});
let VerifyOtpDto = class VerifyOtpDto extends (0, _zoddto.createZodDto)(VerifyOtpSchema) {
};
const RequestOtpSchema = _zod.z.object({
    userAccountId: _zod.z.uuid()
});
let RequestOtpDto = class RequestOtpDto extends (0, _zoddto.createZodDto)(RequestOtpSchema) {
};
const PatientLoginSchema = _zod.z.object({
    email: _zod.z.email(),
    password: _zod.z.string().min(1)
});
let PatientLoginDto = class PatientLoginDto extends (0, _zoddto.createZodDto)(PatientLoginSchema) {
};
const RequestPasswordResetSchema = _zod.z.object({
    email: _zod.z.email()
});
let RequestPasswordResetDto = class RequestPasswordResetDto extends (0, _zoddto.createZodDto)(RequestPasswordResetSchema) {
};
const VerifyPasswordResetCodeSchema = _zod.z.object({
    email: _zod.z.email(),
    code: _zod.z.string().length(6)
});
let VerifyPasswordResetCodeDto = class VerifyPasswordResetCodeDto extends (0, _zoddto.createZodDto)(VerifyPasswordResetCodeSchema) {
};
const ConfirmPasswordResetSchema = _zod.z.object({
    email: _zod.z.email(),
    code: _zod.z.string().length(6),
    newPassword: _zod.z.string().min(8).max(200)
});
let ConfirmPasswordResetDto = class ConfirmPasswordResetDto extends (0, _zoddto.createZodDto)(ConfirmPasswordResetSchema) {
};

//# sourceMappingURL=register.dto.js.map