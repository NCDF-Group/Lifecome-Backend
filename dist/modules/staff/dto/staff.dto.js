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
    get AcceptStaffInvitationDto () {
        return AcceptStaffInvitationDto;
    },
    get AcceptStaffInvitationSchema () {
        return AcceptStaffInvitationSchema;
    },
    get ChangeOwnPasswordDto () {
        return ChangeOwnPasswordDto;
    },
    get ChangeOwnPasswordSchema () {
        return ChangeOwnPasswordSchema;
    },
    get CreateStaffDto () {
        return CreateStaffDto;
    },
    get CreateStaffInvitationDto () {
        return CreateStaffInvitationDto;
    },
    get CreateStaffInvitationSchema () {
        return CreateStaffInvitationSchema;
    },
    get CreateStaffSchema () {
        return CreateStaffSchema;
    },
    get ListStaffQueryDto () {
        return ListStaffQueryDto;
    },
    get ListStaffQuerySchema () {
        return ListStaffQuerySchema;
    },
    get MAX_AVATAR_BYTES () {
        return _avatardto.MAX_AVATAR_BYTES;
    },
    get StaffRoleSchema () {
        return StaffRoleSchema;
    },
    get StaffStatusSchema () {
        return StaffStatusSchema;
    },
    get UpdateOwnProfileDto () {
        return UpdateOwnProfileDto;
    },
    get UpdateOwnProfileSchema () {
        return UpdateOwnProfileSchema;
    },
    get UpdateStaffDto () {
        return UpdateStaffDto;
    },
    get UpdateStaffSchema () {
        return UpdateStaffSchema;
    },
    get UploadAvatarDto () {
        return _avatardto.UploadAvatarDto;
    }
});
const _zod = require("zod");
const _zoddto = require("../../../common/validation/zod-dto");
const _paginationdto = require("../../../common/dto/pagination.dto");
const _avatardto = require("../../../common/dto/avatar.dto");
const StaffRoleSchema = _zod.z.enum([
    'platform_administrator',
    'clinical_administrator',
    'hmo_operations',
    'support_agent',
    'clinician'
]);
const StaffStatusSchema = _zod.z.enum([
    'pending',
    'active',
    'suspended'
]);
const CreateStaffSchema = _zod.z.object({
    email: _zod.z.email(),
    password: _zod.z.string().min(10).max(200),
    fullName: _zod.z.string().min(1).max(200),
    role: StaffRoleSchema,
    /** Required for `clinician`: the provider profile this doctor's login works as. */ providerId: _zod.z.uuid().optional()
});
let CreateStaffDto = class CreateStaffDto extends (0, _zoddto.createZodDto)(CreateStaffSchema) {
};
const UpdateStaffSchema = _zod.z.object({
    fullName: _zod.z.string().min(1).max(200).optional(),
    role: StaffRoleSchema.optional(),
    // Pending is reserved for the invitation flow and cannot be set manually from the console.
    status: _zod.z.enum([
        'active',
        'suspended'
    ]).optional(),
    providerId: _zod.z.uuid().nullable().optional()
});
let UpdateStaffDto = class UpdateStaffDto extends (0, _zoddto.createZodDto)(UpdateStaffSchema) {
};
const CreateStaffInvitationSchema = _zod.z.object({
    email: _zod.z.email(),
    fullName: _zod.z.string().trim().min(1).max(200),
    role: StaffRoleSchema,
    /** Required for `clinician`: the provider profile this doctor's login works as. */ providerId: _zod.z.uuid().optional(),
    /** Optional administrator-chosen temporary password; otherwise a random one is generated. */ temporaryPassword: _zod.z.string().min(10).max(200).optional()
});
let CreateStaffInvitationDto = class CreateStaffInvitationDto extends (0, _zoddto.createZodDto)(CreateStaffInvitationSchema) {
};
const AcceptStaffInvitationSchema = _zod.z.object({
    newPassword: _zod.z.string().min(10).max(200),
    confirmPassword: _zod.z.string().min(10).max(200)
}).refine((input)=>input.newPassword === input.confirmPassword, {
    path: [
        'confirmPassword'
    ],
    message: 'Passwords do not match.'
});
let AcceptStaffInvitationDto = class AcceptStaffInvitationDto extends (0, _zoddto.createZodDto)(AcceptStaffInvitationSchema) {
};
const UpdateOwnProfileSchema = _zod.z.object({
    fullName: _zod.z.string().trim().min(1).max(200)
});
let UpdateOwnProfileDto = class UpdateOwnProfileDto extends (0, _zoddto.createZodDto)(UpdateOwnProfileSchema) {
};
const ChangeOwnPasswordSchema = _zod.z.object({
    currentPassword: _zod.z.string().min(1).max(200),
    newPassword: _zod.z.string().min(10).max(200)
});
let ChangeOwnPasswordDto = class ChangeOwnPasswordDto extends (0, _zoddto.createZodDto)(ChangeOwnPasswordSchema) {
};
const ListStaffQuerySchema = _paginationdto.PaginationQuerySchema.extend({
    role: StaffRoleSchema.optional(),
    status: StaffStatusSchema.optional()
});
let ListStaffQueryDto = class ListStaffQueryDto extends (0, _zoddto.createZodDto)(ListStaffQuerySchema) {
};

//# sourceMappingURL=staff.dto.js.map