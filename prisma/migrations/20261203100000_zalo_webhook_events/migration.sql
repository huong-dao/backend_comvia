-- Sự kiện Zalo gửi thẳng vào Webhook URL của app (giai đoạn quan sát: lưu + kiểm chữ ký).
CREATE TYPE "ZaloWebhookSignatureStatus" AS ENUM ('VALID', 'INVALID', 'MISSING', 'NOT_CONFIGURED');

CREATE TABLE "ZaloWebhookEvent" (
  "id" TEXT NOT NULL,
  "bodyHash" TEXT NOT NULL,
  "eventName" TEXT,
  "appId" TEXT,
  "oaId" TEXT,
  "numRetry" INTEGER,
  "signatureStatus" "ZaloWebhookSignatureStatus" NOT NULL,
  "signatureVariant" TEXT,
  "headersJson" JSONB NOT NULL,
  "rawBody" TEXT NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ZaloWebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ZaloWebhookEvent_bodyHash_key" ON "ZaloWebhookEvent"("bodyHash");
CREATE INDEX "ZaloWebhookEvent_eventName_receivedAt_idx" ON "ZaloWebhookEvent"("eventName", "receivedAt");
CREATE INDEX "ZaloWebhookEvent_receivedAt_idx" ON "ZaloWebhookEvent"("receivedAt");
