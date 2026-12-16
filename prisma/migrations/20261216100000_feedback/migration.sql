-- Góp ý: Owner gửi, ADMIN trả lời (BR-FEEDBACK-*).
CREATE TYPE "FeedbackCategory" AS ENUM ('COMVIA', 'FIRMOPS');

CREATE TABLE "Feedback" (
  "id" TEXT NOT NULL,
  "category" "FeedbackCategory" NOT NULL,
  "title" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "workspaceId" TEXT,
  "reply" TEXT,
  "repliedAt" TIMESTAMP(3),
  "repliedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Feedback_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Feedback_authorId_createdAt_idx" ON "Feedback"("authorId", "createdAt");
CREATE INDEX "Feedback_category_createdAt_idx" ON "Feedback"("category", "createdAt");
CREATE INDEX "Feedback_repliedAt_idx" ON "Feedback"("repliedAt");

ALTER TABLE "Feedback"
  ADD CONSTRAINT "Feedback_authorId_fkey"
  FOREIGN KEY ("authorId") REFERENCES "User"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
