-- Public API góp ý cho website bên thứ ba (BR-FEEDBACK-05): trạng thái đã đọc riêng của website.
ALTER TABLE "Feedback" ADD COLUMN "siteReadAt" TIMESTAMP(3);

-- Phục vụ lọc theo workspace của API key và giới hạn tốc độ tạo góp ý.
CREATE INDEX "Feedback_workspaceId_createdAt_idx" ON "Feedback"("workspaceId", "createdAt");
