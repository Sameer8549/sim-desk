-- AlterTable
ALTER TABLE "CapabilityToken" ADD COLUMN "metadata" JSONB;

-- CreateTable
CREATE TABLE "SuspensionDraft" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SuspensionDraft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SuspensionDraft_employeeId_idx" ON "SuspensionDraft"("employeeId");

-- CreateIndex
CREATE INDEX "SuspensionDraft_assetId_idx" ON "SuspensionDraft"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "Reminder_assetId_employeeId_dueDate_stage_key" ON "Reminder"("assetId", "employeeId", "dueDate", "stage");

-- AddForeignKey
ALTER TABLE "SuspensionDraft" ADD CONSTRAINT "SuspensionDraft_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuspensionDraft" ADD CONSTRAINT "SuspensionDraft_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
