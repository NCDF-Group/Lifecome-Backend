import { SetMetadata } from '@nestjs/common';

export const IDEMPOTENT_KEY = 'idempotent';

export interface IdempotentOptions {
  /**
   * When true, a request without an `Idempotency-Key` header is handled as usual, and one with a key
   * gets the replay protection. For endpoints that clients already call without a key, where the
   * operation is also made safe to repeat on the server (e.g. Stripe checkout).
   */
  optional?: boolean;
}

/**
 * Marks a handler as idempotent by `Idempotency-Key` header. Apply to any endpoint with a
 * money-moving or booking side effect (payment intents, authorisation requests, appointment
 * confirmation, notification sends) — see blueprint §7.1 and §13. The key is required unless
 * `optional` is set.
 */
export const Idempotent = (options: IdempotentOptions = {}): MethodDecorator =>
  SetMetadata<string, Required<IdempotentOptions>>(IDEMPOTENT_KEY, { optional: options.optional ?? false });
