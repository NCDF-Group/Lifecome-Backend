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
    get JwtAuthGuard () {
        return JwtAuthGuard;
    },
    get isStaffToken () {
        return isStaffToken;
    }
});
const _common = require("@nestjs/common");
const _jwt = require("@nestjs/jwt");
const _schema = require("../../db/schema");
const _configuration = require("../config/configuration");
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
const STAFF_ROLES = _schema.staffRoleEnum.enumValues;
let JwtAuthGuard = class JwtAuthGuard {
    async canActivate(context) {
        const request = context.switchToHttp().getRequest();
        const header = request.headers.authorization;
        const token = Array.isArray(header) ? header[0] : header;
        const bearer = token?.startsWith('Bearer ') ? token.slice('Bearer '.length) : undefined;
        if (!bearer) {
            throw new _common.UnauthorizedException('Sign in required.');
        }
        let payload;
        try {
            payload = await this.jwt.verifyAsync(bearer, {
                secret: this.config.staffJwtSecret
            });
        } catch  {
            throw new _common.UnauthorizedException('Your session has expired. Sign in again.');
        }
        if (!isStaffToken(payload)) {
            throw new _common.UnauthorizedException('Sign in with a staff account.');
        }
        request.staff = {
            sub: payload.sub,
            email: payload.email,
            role: payload.role
        };
        return true;
    }
    constructor(jwt, config){
        this.jwt = jwt;
        this.config = config;
    }
};
JwtAuthGuard = _ts_decorate([
    (0, _common.Injectable)(),
    _ts_metadata("design:type", Function),
    _ts_metadata("design:paramtypes", [
        typeof _jwt.JwtService === "undefined" ? Object : _jwt.JwtService,
        typeof _configuration.AppConfigService === "undefined" ? Object : _configuration.AppConfigService
    ])
], JwtAuthGuard);
function isStaffToken(payload) {
    return typeof payload.sub === 'string' && typeof payload.email === 'string' && typeof payload.role === 'string' && STAFF_ROLES.includes(payload.role) && payload.sid === undefined;
}

//# sourceMappingURL=jwt-auth.guard.js.map