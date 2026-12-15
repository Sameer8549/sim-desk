-- CreateTable TelecomRequest
CREATE TABLE "TelecomRequest" (
  "id" TEXT NOT NULL,
  "assetId" TEXT NOT NULL,
  "iccid" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "mode" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "draftText" TEXT,
  "confirmedBy" TEXT NOT NULL,
  "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "TelecomRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TelecomRequest_assetId_createdAt_idx" ON "TelecomRequest"("assetId", "createdAt");

-- CreateIndex
CREATE INDEX "TelecomRequest_reference_idx" ON "TelecomRequest"("reference");

-- AddForeignKey
ALTER TABLE "TelecomRequest" ADD CONSTRAINT "TelecomRequest_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
