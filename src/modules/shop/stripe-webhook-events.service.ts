import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type Stripe from 'stripe';

import { DRIZZLE, type Database } from '../../db/client';
import { stripeWebhookEvents } from '../../db/schema';

/**
 * Makes the Stripe webhook idempotent per event. Stripe may deliver one event more than once (and
 * retries any delivery that didn't get a 2xx), so an event is claimed by its id before it's handled:
 * only the first delivery acts on it. The handlers are also written to be safe to repeat; this stops
 * a repeat from doing the work at all.
 */
@Injectable()
export class StripeWebhookEventsService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  /** True for the first delivery of this event; false if it was already claimed */
  async claim(event: Stripe.Event): Promise<boolean> {
    const claimed = await this.db
      .insert(stripeWebhookEvents)
      .values({ eventId: event.id, type: event.type })
      .onConflictDoNothing({ target: stripeWebhookEvents.eventId })
      .returning({ eventId: stripeWebhookEvents.eventId });
    return claimed.length > 0;
  }

  /** Handling failed: frees the event so Stripe's retry of it is handled in full */
  async release(eventId: string): Promise<void> {
    await this.db.delete(stripeWebhookEvents).where(eq(stripeWebhookEvents.eventId, eventId));
  }
}
