-- CreateEnum (swap BillStatus: replace UPLOADED with READING, add NEEDS_MAPPING, SCANNED, FAILED)
CREATE TYPE "BillStatus_new" AS ENUM ('READING', 'NEEDS_MAPPING', 'SCANNED', 'PARSED', 'COMPARED', 'FAILED');

ALTER TABLE "Bill" ALTER COLUMN "status" DROP DEFAULT;

ALTER TABLE "Bill"
  ALTER COLUMN "status" TYPE "BillStatus_new"
  USING (
    CASE
      WHEN "status"::text = 'UPLOADED' THEN 'READING'::"BillStatus_new"
      ELSE "status"::text::"BillStatus_new"
    END
  );

DROP TYPE "BillStatus";
ALTER TYPE "BillStatus_new" RENAME TO "BillStatus";

-- CreateEnum
CREATE TYPE "SavingStatus" AS ENUM ('PENDING', 'REALISED');

-- AlterTable Bill
ALTER TABLE "Bill"
  ADD COLUMN "mimeType" TEXT,
  ADD COLUMN "fileSizeBytes" INTEGER,
  ADD COLUMN "storagePath" TEXT,
  ADD COLUMN "sha256" TEXT,
  ADD COLUMN "statusMessage" TEXT,
  ADD COLUMN "ocrUsed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "previewRows" JSONB,
  ADD COLUMN "parsedRows" JSONB,
  ADD COLUMN "columnMappingId" TEXT,
  ADD COLUMN "comparedAt" TIMESTAMP(3),
  ALTER COLUMN "status" SET DEFAULT 'READING';

-- AlterTable BillLine
ALTER TABLE "BillLine"
  ADD COLUMN "normalizedNumber" TEXT,
  ADD COLUMN "planText" TEXT,
  ADD COLUMN "taxAmount" DECIMAL(10,2),
  ADD COLUMN "manualNote" TEXT,
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "reviewedBy" TEXT,
  ADD COLUMN "verifiedBy" TEXT;

-- CreateTable Saving
CREATE TABLE "Saving" (
  "id" TEXT NOT NULL,
  "billId" TEXT NOT NULL,
  "billLineId" TEXT,
  "assetId" TEXT,
  "normalizedNumber" TEXT NOT NULL,
  "month" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "monthlyAmount" DECIMAL(10,2) NOT NULL,
  "status" "SavingStatus" NOT NULL DEFAULT 'PENDING',
  "realisedBillId" TEXT,
  "realisedMonth" TEXT,
  "realisedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "Saving_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Bill_status_idx" ON "Bill"("status");
CREATE INDEX "BillLine_normalizedNumber_idx" ON "BillLine"("normalizedNumber");
CREATE INDEX "Saving_status_month_idx" ON "Saving"("status", "month");
CREATE INDEX "Saving_normalizedNumber_status_idx" ON "Saving"("normalizedNumber", "status");

-- AddForeignKey
ALTER TABLE "Saving" ADD CONSTRAINT "Saving_billId_fkey" FOREIGN KEY ("billId") REFERENCES "Bill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Saving" ADD CONSTRAINT "Saving_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
