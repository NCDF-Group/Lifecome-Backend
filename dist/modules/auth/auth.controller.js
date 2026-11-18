"use strict";
Object.defineProperty(exports, "__esModule", {
    value: true
});
Object.defineProperty(exports, "AuthController", {
    enumerable: true,
    get: function() {
        return AuthController;
    }
});
const _common = require("@nestjs/common");
const _swagger = require("@nestjs/swagger");
const _authservice = require("./auth.service");
const _authdto = require("./dto/auth.dto");
const _staffdto = require("../staff/dto/staff.dto");
const _staffinvitepage = require("./staff-invite-page");
function _ts_decorate(decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") {
        r = Reflect.decorate(decorators, target, key, desc);
    } else {
        for(var i = decorators.length - 1; i >= 0; i--){
            if (d = decorators[i]) {
                r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
            }
        }
    }
    return c > 3 && r && Object.defineProperty(target, key, r), r;
}
function _ts_metadata(metadataKey, metadataValue) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") {
        return Reflect.metadata(metadataKey, metadataValue);
    }
}
function _ts_param(paramIndex, decorator) {
    return function(target, key) {
        decorator(target, key, paramIndex);
    };
}
let AuthController = class AuthController {
    login(body) {
        return this.auth.login(body);
    }
    /** Browser page for a one-time staff password setup link. */ clientScript(reply) {
        return reply.type('application/javascript; charset=utf-8').send(_staffinvitepage.STAFF_INVITE_CLIENT_JS);
    }
    clientStyles(reply) {
        return reply.type('text/css; charset=utf-8').send(_staffinvitepage.STAFF_INVITE_CLIENT_CSS);
    }
    async invitationPage(token, reply) {
        const preview = await this.auth.previewInvitation(token);
        return reply.code(preview.ok ? _common.HttpStatus.OK : _common.HttpStatus.GONE).type('text/html; charset=utf-8').send((0, _staffinvitepage.renderStaffInvitePage)(preview, token));
    }
    async acceptInvitation(token, body) {
        const staff = await this.auth.acceptInvitation(token, body);
        return {
            status: 'ok',
            staff,
            message: 'Password set. You can now sign in.'
        };
    }
    constructor(auth){
        this.auth = auth;
    }
};
_ts_decorate([
    (0, _common.Post)('login'),
    _ts_param(0, (0, _common.Body)()),
    _ts_metadata("design:type", Function),
    _ts_metadata("design:paramtypes", [
        typeof _authdto.StaffLoginDto === "undefined" ? Object : _authdto.StaffLoginDto
    ]),
    _ts_metadata("design:returntype", typeof Promise === "undefined" ? Object : Promise)
], AuthController.prototype, "login", null);
_ts_decorate([
    (0, _common.Get)('invites/client.js'),
    _ts_param(0, (0, _common.Res)()),
    _ts_metadata("design:type", Function),
    _ts_metadata("design:paramtypes", [
        typeof FastifyReply === "undefined" ? Object : FastifyReply
    ]),
    _ts_metadata("design:returntype", typeof FastifyReply === "undefined" ? Object : FastifyReply)
], AuthController.prototype, "clientScript", null);
_ts_decorate([
    (0, _common.Get)('invites/client.css'),
    _ts_param(0, (0, _common.Res)()),
    _ts_metadata("design:type", Function),
    _ts_metadata("design:paramtypes", [
        typeof FastifyReply === "undefined" ? Object : FastifyReply
    ]),
    _ts_metadata("design:returntype", typeof FastifyReply === "undefined" ? Object : FastifyReply)
], AuthController.prototype, "clientStyles", null);
_ts_decorate([
    (0, _common.Get)('invites/:token'),
    _ts_param(0, (0, _common.Param)('token')),
    _ts_param(1, (0, _common.Res)()),
    _ts_metadata("design:type", Function),
    _ts_metadata("design:paramtypes", [
        String,
        typeof FastifyReply === "undefined" ? Object : FastifyReply
    ]),
    _ts_metadata("design:returntype", Promise)
], AuthController.prototype, "invitationPage", null);
_ts_decorate([
    (0, _common.Post)('invites/:token/accept'),
    (0, _common.HttpCode)(_common.HttpStatus.OK),
    _ts_param(0, (0, _common.Param)('token')),
    _ts_param(1, (0, _common.Body)()),
    _ts_metadata("design:type", Function),
    _ts_metadata("design:paramtypes", [
        String,
        typeof _staffdto.AcceptStaffInvitationDto === "undefined" ? Object : _staffdto.AcceptStaffInvitationDto
    ]),
    _ts_metadata("design:returntype", Promise)
], AuthController.prototype, "acceptInvitation", null);
AuthController = _ts_decorate([
    (0, _swagger.ApiTags)('auth'),
    (0, _common.Controller)('admin/auth'),
    _ts_metadata("design:type", Function),
    _ts_metadata("design:paramtypes", [
        typeof _authservice.AuthService === "undefined" ? Object : _authservice.AuthService
    ])
], AuthController);

//# sourceMappingURL=auth.controller.js.map