import { createHash } from 'node:crypto';

import { CallHandler, ExecutionContext, HttpStatus, Inject, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import { Observable, from } from 'rxjs';
import { switchMap, tap } from 'rxjs/operators';

import { AppException, CommonErrorCodes } from '../errors/app-exception';
import { REDIS_CLIENT } from '../../queue/redis.module';
import { IDEMPOTENT_KEY, type IdempotentOptions } from './idempotent.decorator';

const HEADER = 'idempotency-key';
const RESULT_TTL_SECONDS = 60 * 60 * 24; // keep a replayable result for 24h, as Stripe does
const LOCK_TTL_SECONDS = 30; // a request should not legitimately take longer than this
const MAX_KEY_LENGTH = 255; // Stripe's limit, so a key can be passed on unchanged

/** What's kept under a key: the request it was first used for, and its result once there is one */
interface Entry {
  fingerprint: string;
  state: 'processing' | 'done';
  result?: unknown;
}

/** The request a key belongs to: the same key with another body is a different operation */
function fingerprintOf(request: FastifyRequest): string {
  return createHash('sha256')
    .update(`${request.method} ${request.routeOptions?.url ?? request.url}\n${JSON.stringify(request.params ?? null)}\n${JSON.stringify(request.body ?? null)}`)
    .digest('hex');
}

/** Entries written before the fingerprint existed were the bare result, or the word 'processing' */
function readEntry(raw: string, fingerprint: string): Entry {
  if (raw === 'processing') return { fingerprint, state: 'processing' };
  const parsed = JSON.parse(raw) as unknown;
  if (parsed && typeof parsed === 'object' && 'fingerprint' in parsed && 'state' in parsed) return parsed as Entry;
  return { fingerprint, state: 'done', result: parsed };
}

/**
 * For handlers marked `@Idempotent()`: an `Idempotency-Key` header makes the request safe to send
 * again. The first request with a key runs; a repeat while it runs gets 409, and a repeat after it
 * finished gets the first result instead of running the handler again — required for payment,
 * authorisation and booking requests (blueprint §7.1, §13). It follows Stripe's rules
 * (https://docs.stripe.com/api/idempotent_requests): results are kept for 24 hours, keys are at most
 * 255 characters, and reusing a key for a different request is refused rather than replayed.
 *
 * Built on a single Redis: SET NX claims the key (only one request can win it), the result replaces
 * the claim on success, and the claim is deleted on failure so a failed request can be retried with
 * the same key. It is not a distributed-transaction guarantee, but it stops a repeated "Pay" from
 * running twice.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const options = this.reflector.get<Required<IdempotentOptions> | undefined>(IDEMPOTENT_KEY, context.getHandler());
    if (!options) {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const header = request.headers[HEADER];
    const key = typeof header === 'string' ? header.trim() : '';
    if (!key) {
      if (options.optional) return next.handle();
      throw new AppException(CommonErrorCodes.IDEMPOTENCY_KEY_REQUIRED, `This request must include an '${HEADER}' header.`);
    }
    if (key.length > MAX_KEY_LENGTH) {
      throw new AppException(CommonErrorCodes.VALIDATION_FAILED, `The '${HEADER}' header must be at most ${MAX_KEY_LENGTH} characters.`);
    }

    // Scoped to the caller: a key is only ever replayed for the same signed-in patient/staff member,
    // so one person guessing or reusing another's key can never be handed that person's response.
    const caller = request as FastifyRequest & { patientAccount?: { sub: string }; staff?: { sub: string } };
    const subject = caller.patientAccount?.sub ?? caller.staff?.sub ?? 'anonymous';
    const redisKey = `idempotency:${subject}:${request.routeOptions?.url ?? request.url}:${key}`;
    const fingerprint = fingerprintOf(request);
    const claim: Entry = { fingerprint, state: 'processing' };

    return from(this.redis.set(redisKey, JSON.stringify(claim), 'EX', LOCK_TTL_SECONDS, 'NX')).pipe(
      switchMap((won) => {
        // Only one request can claim a key; any other gets the first one's result, or waits for it
        if (won !== 'OK') return from(this.replay(redisKey, fingerprint));
        return next.handle().pipe(
          tap({
            next: (result: unknown) => {
              const done: Entry = { fingerprint, state: 'done', result: result ?? null };
              void this.redis.set(redisKey, JSON.stringify(done), 'EX', RESULT_TTL_SECONDS);
            },
            error: () => {
              void this.redis.del(redisKey);
            },
          }),
        );
      }),
    );
  }

  /** Another request already holds this key: its result, or why this one can't have it yet */
  private async replay(redisKey: string, fingerprint: string): Promise<unknown> {
    const raw = await this.redis.get(redisKey);
    // The first request failed and gave the key back in the meantime: the client can send it again
    if (raw === null) throw this.inProgress();
    const entry = readEntry(raw, fingerprint);
    if (entry.fingerprint !== fingerprint) {
      throw new AppException(
        CommonErrorCodes.IDEMPOTENCY_KEY_REUSED,
        'This idempotency key was already used for a different request. Use a new key for a new request.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    if (entry.state === 'processing') throw this.inProgress();
    return entry.result ?? null;
  }

  private inProgress() {
    return new AppException(
      CommonErrorCodes.IDEMPOTENT_REQUEST_IN_PROGRESS,
      'A request with this idempotency key is already being processed. Please wait and try again.',
      HttpStatus.CONFLICT,
    );
  }
}
