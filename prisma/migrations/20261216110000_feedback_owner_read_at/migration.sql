-- Badge Góp ý của Owner: thời điểm Owner đọc câu trả lời (chưa đọc khi null hoặc < repliedAt).
ALTER TABLE "Feedback" ADD COLUMN "ownerReadAt" TIMESTAMP(3);

-- Phục vụ đếm/lọc "chưa đọc" theo từng Owner.
CREATE INDEX "Feedback_authorId_repliedAt_ownerReadAt_idx" ON "Feedback"("authorId", "repliedAt", "ownerReadAt");
