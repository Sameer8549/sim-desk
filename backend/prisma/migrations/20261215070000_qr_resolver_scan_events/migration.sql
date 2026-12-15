-- CreateTable
CREATE TABLE "ScanEvent" (
    "id" TEXT NOT NULL,
    "ts" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "assetId" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "ipHash" TEXT NOT NULL,

    CONSTRAINT "ScanEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ScanEvent_ts_idx" ON "ScanEvent"("ts");

-- CreateIndex
CREATE INDEX "ScanEvent_assetId_idx" ON "ScanEvent"("assetId");

-- Append-only enforcement for ScanEvent
CREATE OR REPLACE FUNCTION prevent_scan_event_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'ScanEvent is append-only: % operations are forbidden', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER scan_event_no_update
  BEFORE UPDATE ON "ScanEvent"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_scan_event_mutation();

CREATE TRIGGER scan_event_no_delete
  BEFORE DELETE ON "ScanEvent"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_scan_event_mutation();
