import {
  Body,
  Controller,
  Post,
  HttpCode,
  HttpStatus,
  Headers,
  Logger,
  Req,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { ZaloDeliveryWebhookService } from '../integrations/zalo/zalo-delivery-webhook.service';
import { ZaloEventWebhookService } from '../integrations/zalo/zalo-event-webhook.service';
import { TopupsService } from '../topups/topups.service';

@Public()
@Controller('webhooks') // Đường dẫn sẽ là /api/v1/webhooks (nếu có set global prefix)
export class WebhooksController {
  private readonly logger = new Logger(WebhooksController.name);

  constructor(
    private readonly topupsService: TopupsService,
    private readonly zaloDeliveryWebhookService: ZaloDeliveryWebhookService,
    private readonly zaloEventWebhookService: ZaloEventWebhookService,
  ) {}

  // Pay2S có 2 cơ chế báo giao dịch khác nhau, cả hai đều có thể gọi vào
  // cùng 1 URL: "Instant Payment Notification" (gắn với Collection Link,
  // body phẳng có orderId/resultCode/m2signature) và "WebHook" (thông báo
  // biến động tài khoản ngân hàng, body có mảng `transactions`, xác thực
  // bằng header Authorization: Bearer <token>). Dùng `any` ở đây để né
  // ValidationPipe toàn cục (chỉ áp dụng được 1 DTO cố định cho @Body),
  // rồi tự phân loại + validate thủ công theo từng nhánh bên service.
  @Post('pay2s')
  @HttpCode(HttpStatus.OK) // Luôn trả về 200 cho Pay2S
  async handlePay2s(
    @Body() body: Record<string, unknown>,
    @Headers('authorization') authorization?: string,
  ) {
    console.log('Nhận webhook từ Pay2S:', body);

    if (Array.isArray(body?.transactions)) {
      return await this.topupsService.handlePay2sBankTransactionWebhook(
        body.transactions,
        authorization,
      );
    }

    return await this.topupsService.handlePay2sWebhook(body);
  }

  /** Trusted relay for Zalo's user_received_message application webhook. */
  @Post('zalo-zns/delivery')
  @HttpCode(HttpStatus.OK)
  async handleZaloZnsDelivery(
    @Body() body: Record<string, unknown>,
    @Headers('authorization') authorization?: string,
  ) {
    return this.zaloDeliveryWebhookService.handleDelivery(body, authorization);
  }

  /**
   * Webhook URL registered on the Zalo app (Zalo POSTs OA/ZBS events here,
   * including the "Kiểm tra" probe). Zalo requires 200 within 2 seconds, and
   * any other answer gets the webhook reported as not working, so this always
   * answers 200 — even for bad signatures or storage errors, which are logged.
   */
  @Post('zalo/events')
  @HttpCode(HttpStatus.OK)
  async handleZaloEvents(
    @Req() req: RawBodyRequest<Request>,
    @Body() body: unknown,
  ) {
    try {
      await this.zaloEventWebhookService.receive({
        rawBody: req.rawBody,
        body,
        headers: req.headers,
      });
    } catch (error) {
      this.logger.error(
        `[Zalo webhook] failed to record event: ${String(error)}`,
      );
    }
    return { ok: true };
  }
}
