-- CreateTable ReportDownload
CREATE TABLE "ReportDownload" (
  "id" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "report" TEXT NOT NULL,
  "groupBy" TEXT NOT NULL,
  "format" TEXT NOT NULL,
  "rangeFrom" TEXT,
  "rangeTo" TEXT,
  "departments" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "rowCount" INTEGER NOT NULL DEFAULT 0,
  "includeFullNumbers" BOOLEAN NOT NULL DEFAULT false,
  "generatedBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ReportDownload_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReportDownload_createdAt_idx" ON "ReportDownload"("createdAt");
