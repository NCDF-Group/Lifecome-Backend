import { Module } from '@nestjs/common';

import { EmailModule } from '../../common/email/email.module';
import { NotificationsAdminController } from './notifications-admin.controller';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { NotificationsProcessor } from './processors/notifications.processor';

@Module({
  imports: [EmailModule],
  controllers: [NotificationsController, NotificationsAdminController],
  providers: [NotificationsService, NotificationsProcessor],
  exports: [NotificationsService],
})
export class NotificationsModule {}
