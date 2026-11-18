import { Processor, WorkerHost } from '@nestjs/bullmq';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { QUEUE_NAMES } from '../../queue/queue.module';
import { RemindersService } from './reminders.service';

/** Runs the visit-reminder sweep each time its scheduled job fires. */
@Processor(QUEUE_NAMES.REMINDERS)
export class RemindersProcessor extends WorkerHost {
  constructor(
    private readonly reminders: RemindersService,
    @InjectPinoLogger(RemindersProcessor.name) private readonly logger: PinoLogger,
  ) {
    super();
  }

  async process(): Promise<void> {
    const sent = await this.reminders.sweep();
    if (sent > 0) this.logger.info({ sent }, 'Visit reminders queued');
  }
}
