-- Kết quả xử lý sự kiện webhook Zalo (biên nhận ZNS -> MessageLog.providerDeliveredAt).
ALTER TABLE "ZaloWebhookEvent" ADD COLUMN "processingResult" TEXT;
