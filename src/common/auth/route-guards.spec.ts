import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * Every route must sit behind a guard (staff `JwtAuthGuard` or `PatientAuthGuard`) unless it is
 * deliberately public and listed here. There is no global guard, so forgetting `@UseGuards` on a new
 * controller would otherwise publish its data to anyone on the internet.
 */
const PUBLIC_ROUTES = new Set([
  // Patient sign-up, sign-in, one-time codes and password resets happen before there is a session
  'POST /identity/register',
  'POST /identity/login',
  'POST /identity/otp/request',
  'POST /identity/otp/verify',
  'POST /identity/password-reset/request',
  'POST /identity/password-reset/verify',
  'POST /identity/password-reset/confirm',
  // Staff sign-in and the invitation page staff open from their email
  'POST /admin/auth/login',
  'GET /admin/auth/invites/client.js',
  'GET /admin/auth/invites/client.css',
  'GET /admin/auth/invites/:token',
  'POST /admin/auth/invites/:token/accept',
  // Payment providers call these; each checks the provider's own signature or shared secret
  'POST /payments/webhook',
  'POST /shop/payments/webhook',
  // Uptime checks
  'GET /health/live',
  'GET /health/ready',
  // Public catalogue content the website shows before sign-in. Read-only, and no patient data:
  // each has a signed-in "/me" counterpart for anything personal.
  'GET /care/overview',
  'GET /care/services',
  'GET /gp/hub',
  'GET /gp/clinics',
  'GET /gp/clinics/:id',
  'GET /gp/menopause/overview',
  'GET /insurance/overview',
  'GET /insurance/products',
  'GET /insurance/products/:id',
  'GET /insurance/providers',
  'GET /insurance/claims-support',
  'GET /services/overview',
  'GET /services/emergency-guidance',
  'GET /shop/products',
  'GET /shop/products/:id',
  'GET /shop/categories',
  'GET /wellbeing/hub',
  'GET /wellbeing/sessions/catalogue',
]);

type Controller = abstract new (...args: never[]) => unknown;

function controllerFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return controllerFiles(full);
    return entry.name.endsWith('.controller.ts') ? [full] : [];
  });
}

const hasGuards = (target: object) => ((Reflect.getMetadata(GUARDS_METADATA, target) as unknown[] | undefined) ?? []).length > 0;
const join2 = (...parts: (string | undefined)[]) =>
  '/' + parts.flatMap((part) => (part ?? '').split('/')).filter(Boolean).join('/');

async function allRoutes(): Promise<{ route: string; guarded: boolean; file: string }[]> {
  const modules = join(__dirname, '..', '..', 'modules');
  const routes: { route: string; guarded: boolean; file: string }[] = [];
  for (const file of controllerFiles(modules)) {
    const exported = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
    for (const value of Object.values(exported)) {
      if (typeof value !== 'function' || Reflect.getMetadata(PATH_METADATA, value) === undefined) continue;
      const controller = value as Controller;
      const base = Reflect.getMetadata(PATH_METADATA, controller) as string;
      const prototype = controller.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(prototype)) {
        const handler = prototype[name];
        if (name === 'constructor' || typeof handler !== 'function') continue;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        if (method === undefined) continue;
        const path = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
        routes.push({
          route: `${RequestMethod[method]} ${join2(base, path === '/' ? '' : path)}`,
          guarded: hasGuards(controller) || hasGuards(handler),
          file: relative(modules, file),
        });
      }
    }
  }
  return routes;
}

describe('route guards', () => {
  let routes: Awaited<ReturnType<typeof allRoutes>> = [];
  // Importing every controller pulls in most of the app, which takes a few seconds
  beforeAll(async () => {
    routes = await allRoutes();
  }, 60_000);

  it('finds the controllers', () => {
    expect(routes.length).toBeGreaterThan(200);
  });

  it('protects every route that is not deliberately public', () => {
    const open = routes.filter((entry) => !entry.guarded && !PUBLIC_ROUTES.has(entry.route));
    expect(open.map((entry) => `${entry.route} (${entry.file})`)).toEqual([]);
  });

  it('keeps the public list honest: each listed route exists and is still unguarded', () => {
    const stale = [...PUBLIC_ROUTES].filter((route) => !routes.some((entry) => entry.route === route && !entry.guarded));
    expect(stale).toEqual([]);
  });
});
