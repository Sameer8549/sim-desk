-- CreateEnum (swap NotificationStatus PENDING -> QUEUED and add DELIVERED)
CREATE TYPE "NotificationStatus_new" AS ENUM ('QUEUED', 'SENT', 'DELIVERED', 'FAILED');

ALTER TABLE "Notification" ALTER COLUMN "status" DROP DEFAULT;

ALTER TABLE "Notification"
  ALTER COLUMN "status" TYPE "NotificationStatus_new"
  USING (
    CASE
      WHEN "status"::text = 'PENDING' THEN 'QUEUED'::"NotificationStatus_new"
      ELSE "status"::text::"NotificationStatus_new"
    END
  );

DROP TYPE "NotificationStatus";
ALTER TYPE "NotificationStatus_new" RENAME TO "NotificationStatus";

-- DropIndex
DROP INDEX IF EXISTS "Notification_status_createdAt_idx";

-- AlterTable
ALTER TABLE "Notification"
  ADD COLUMN "assetId" TEXT,
  ADD COLUMN "provider" TEXT,
  ADD COLUMN "providerMessageId" TEXT,
  ADD COLUMN "retryCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "scheduledFor" TIMESTAMP(3),
  ADD COLUMN "deliveredAt" TIMESTAMP(3),
  ADD COLUMN "failedAt" TIMESTAMP(3),
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN "status" SET DEFAULT 'QUEUED';

-- CreateIndex
CREATE UNIQUE INDEX "Notification_providerMessageId_key" ON "Notification"("providerMessageId");

-- CreateIndex
CREATE INDEX "Notification_status_scheduledFor_createdAt_idx" ON "Notification"("status", "scheduledFor", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_employeeId_status_idx" ON "Notification"("employeeId", "status");
