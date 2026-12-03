import { Module } from '@nestjs/common';
import { ZaloOAuthClient } from './zalo-oauth.client';
import { ZaloDeliveryWebhookService } from './zalo-delivery-webhook.service';
import { ZaloEventWebhookService } from './zalo-event-webhook.service';
import { ZaloZnsClient } from './zalo-zns.client';

@Module({
  providers: [
    ZaloOAuthClient,
    ZaloZnsClient,
    ZaloDeliveryWebhookService,
    ZaloEventWebhookService,
  ],
  exports: [
    ZaloOAuthClient,
    ZaloZnsClient,
    ZaloDeliveryWebhookService,
    ZaloEventWebhookService,
  ],
})
export class ZaloModule {}
