import type { CallHandler, ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { Redis } from 'ioredis';
import { firstValueFrom, from, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { IdempotencyInterceptor } from './idempotency.interceptor';
import { IDEMPOTENT_KEY } from './idempotent.decorator';

/** Just enough of Redis for the interceptor: SET (with NX), GET and DEL on an in-memory map */
function fakeRedis() {
  const store = new Map<string, string>();
  return {
    store,
    set: vi.fn((key: string, value: string, ...args: unknown[]) => {
      if (args.includes('NX') && store.has(key)) return Promise.resolve(null);
      store.set(key, value);
      return Promise.resolve('OK');
    }),
    get: vi.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    del: vi.fn((key: string) => Promise.resolve(store.delete(key) ? 1 : 0)),
  };
}

function setup(options: { optional: boolean } | undefined = { optional: false }) {
  const redis = fakeRedis();
  const reflector = { get: vi.fn((key: string) => (key === IDEMPOTENT_KEY ? options : undefined)) } as unknown as Reflector;
  const interceptor = new IdempotencyInterceptor(reflector, redis as unknown as Redis);
  const send = (headers: Record<string, string>, body: unknown, handler: CallHandler) => {
    const request = { method: 'POST', url: '/tests/orders', routeOptions: { url: '/tests/orders' }, headers, body, params: {}, patientAccount: { sub: 'account-1' } };
    const context = { switchToHttp: () => ({ getRequest: () => request }), getHandler: () => () => undefined } as unknown as ExecutionContext;
    // A refusal before the handler runs is thrown straight away; Nest turns either form into a response
    return Promise.resolve().then(() => firstValueFrom(interceptor.intercept(context, handler)));
  };
  return { redis, send };
}

const handlerReturning = (result: unknown) => ({ handle: vi.fn(() => of(result)) });

describe('requests sent again with the same Idempotency-Key', () => {
  it('runs the first request and hands any repeat its result, without running it again', async () => {
    const { send } = setup();
    const handler = handlerReturning({ checkoutUrl: 'https://checkout.stripe.com/1' });
    const first = await send({ 'idempotency-key': 'key-1' }, { checkType: 'general_health' }, handler);
    const repeat = await send({ 'idempotency-key': 'key-1' }, { checkType: 'general_health' }, handler);
    expect(repeat).toEqual(first);
    expect(handler.handle).toHaveBeenCalledTimes(1);
  });

  it('tells a repeat to wait while the first request is still running', async () => {
    const { redis, send } = setup();
    const slow = new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 50));
    const first = send({ 'idempotency-key': 'key-1' }, { a: 1 }, { handle: () => from(slow) });
    // Both arrive before either finishes: only one can claim the key
    const repeat = send({ 'idempotency-key': 'key-1' }, { a: 1 }, { handle: vi.fn(() => of({ ok: 'twice' })) });
    await expect(repeat).rejects.toMatchObject({ code: 'IDEMPOTENT_REQUEST_IN_PROGRESS' });
    await expect(first).resolves.toEqual({ ok: true });
    expect(redis.store.size).toBe(1);
  });

  it('refuses a key reused for a different request, as Stripe does', async () => {
    const { send } = setup();
    await send({ 'idempotency-key': 'key-1' }, { checkType: 'general_health' }, handlerReturning({ ok: true }));
    await expect(send({ 'idempotency-key': 'key-1' }, { checkType: 'sexual_health' }, handlerReturning({ ok: true }))).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
  });

  it('lets a failed request be sent again with the same key', async () => {
    const { send } = setup();
    await expect(send({ 'idempotency-key': 'key-1' }, {}, { handle: () => throwError(() => new Error('Stripe was down')) })).rejects.toThrow('Stripe was down');
    const handler = handlerReturning({ ok: true });
    await expect(send({ 'idempotency-key': 'key-1' }, {}, handler)).resolves.toEqual({ ok: true });
    expect(handler.handle).toHaveBeenCalledTimes(1);
  });

  it('requires a key on endpoints that insist, and lets optional ones through without one', async () => {
    await expect(setup({ optional: false }).send({}, {}, handlerReturning({ ok: true }))).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
    await expect(setup({ optional: true }).send({}, {}, handlerReturning({ ok: true }))).resolves.toEqual({ ok: true });
  });

  it("refuses a key longer than Stripe's 255 characters", async () => {
    const { send } = setup();
    await expect(send({ 'idempotency-key': 'k'.repeat(256) }, {}, handlerReturning({ ok: true }))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
