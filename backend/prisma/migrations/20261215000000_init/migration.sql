-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "AssetType" AS ENUM ('SIM', 'MOBILE');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('AVAILABLE', 'ISSUED', 'INACTIVE', 'LOST', 'DAMAGED');

-- CreateEnum
CREATE TYPE "ReturnCondition" AS ENUM ('GOOD', 'DAMAGED');

-- CreateEnum
CREATE TYPE "HandoverKind" AS ENUM ('ISSUE', 'RETURN', 'TRANSFER');

-- CreateEnum
CREATE TYPE "HandoverState" AS ENUM ('WAITING', 'SCANNED', 'FILLED', 'APPROVED', 'REJECTED', 'EXPIRED', 'CLOSED', 'LOCKED');

-- CreateEnum
CREATE TYPE "TransferState" AS ENUM ('RELEASE_PENDING', 'RECEIVE_PENDING', 'READY_FOR_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CapabilityScope" AS ENUM ('EMPLOYEE_ITEMS', 'REMINDER', 'DEPT_HEAD_CONFIRM');

-- CreateEnum
CREATE TYPE "BillStatus" AS ENUM ('UPLOADED', 'PARSED', 'COMPARED');

-- CreateEnum
CREATE TYPE "BillLineCategory" AS ENUM ('MATCHED', 'UNMATCHED', 'EXCEPTION');

-- CreateEnum
CREATE TYPE "ReminderStage" AS ENUM ('DUE', 'OVERDUE_3D', 'NOT_RESPONDING_7D', 'UNRETURNED_14D');

-- CreateEnum
CREATE TYPE "ExtensionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('WHATSAPP');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- CreateTable
CREATE TABLE "Department" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Department_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Employee" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "departmentId" TEXT,
    "designation" TEXT,
    "mobile" TEXT NOT NULL,
    "optedOut" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Employee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Asset" (
    "id" TEXT NOT NULL,
    "type" "AssetType" NOT NULL,
    "status" "AssetStatus" NOT NULL,
    "number" TEXT,
    "iccid" TEXT,
    "operator" TEXT,
    "plan" TEXT,
    "charge" DECIMAL(10,2),
    "device" TEXT,
    "imei" TEXT,
    "serial" TEXT,
    "purchaseDate" TEXT,
    "registeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "department" TEXT,
    "departmentId" TEXT,
    "holderId" TEXT,
    "issuedAt" TIMESTAMP(3),
    "dueDate" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Asset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Assignment" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "dueDate" TIMESTAMP(3),
    "returnedAt" TIMESTAMP(3),
    "lostAt" TIMESTAMP(3),
    "damagedAt" TIMESTAMP(3),
    "condition" "ReturnCondition",
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Handover" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "kind" "HandoverKind" NOT NULL,
    "codeHash" TEXT NOT NULL,
    "state" "HandoverState" NOT NULL DEFAULT 'WAITING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "submittedName" TEXT,
    "submittedEmployeeId" TEXT,
    "submittedDepartment" TEXT,
    "submittedDesignation" TEXT,
    "submittedMobile" TEXT,
    "rejectReason" TEXT,
    "approvedBy" TEXT,
    "batchId" TEXT,

    CONSTRAINT "Handover_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HandoverBatch" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "kind" "HandoverKind" NOT NULL,
    "codeHash" TEXT NOT NULL,
    "state" "HandoverState" NOT NULL DEFAULT 'WAITING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "submittedName" TEXT,
    "submittedEmployeeId" TEXT,
    "submittedDepartment" TEXT,
    "submittedDesignation" TEXT,
    "submittedMobile" TEXT,
    "rejectReason" TEXT,
    "approvedBy" TEXT,

    CONSTRAINT "HandoverBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HandoverItem" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "condition" "ReturnCondition",
    "damageNote" TEXT,
    "state" "HandoverState" NOT NULL DEFAULT 'WAITING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HandoverItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TransferSession" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "fromEmployeeId" TEXT NOT NULL,
    "releaseHandoverId" TEXT NOT NULL,
    "receiveHandoverId" TEXT NOT NULL,
    "state" "TransferState" NOT NULL DEFAULT 'RELEASE_PENDING',
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TransferSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CapabilityToken" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "scope" "CapabilityScope" NOT NULL,
    "employeeId" TEXT,
    "reminderId" TEXT,
    "assetId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CapabilityToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityLog" (
    "id" TEXT NOT NULL,
    "ts" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "action" TEXT NOT NULL,
    "assetId" TEXT,
    "assetRef" TEXT NOT NULL DEFAULT '—',
    "details" TEXT NOT NULL,
    "actor" TEXT NOT NULL,

    CONSTRAINT "ActivityLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Bill" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "provider" TEXT,
    "fileName" TEXT NOT NULL,
    "status" "BillStatus" NOT NULL DEFAULT 'UPLOADED',
    "totalBilled" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalExpected" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "lineCount" INTEGER NOT NULL DEFAULT 0,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Bill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillLine" (
    "id" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "lineNumber" INTEGER NOT NULL,
    "rawNumber" TEXT NOT NULL,
    "assetId" TEXT,
    "billedAmount" DECIMAL(10,2) NOT NULL,
    "expectedAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "category" "BillLineCategory" NOT NULL,
    "reason" TEXT,
    "uncertain" BOOLEAN NOT NULL DEFAULT false,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "verifiedAt" TIMESTAMP(3),

    CONSTRAINT "BillLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ColumnMapping" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "numberColumn" TEXT NOT NULL,
    "amountColumn" TEXT NOT NULL,
    "planColumn" TEXT,
    "taxColumn" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ColumnMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Reminder" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "stage" "ReminderStage" NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "extensionRequestedDate" TEXT,
    "extensionReason" TEXT,
    "extensionStatus" "ExtensionStatus",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Reminder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT,
    "channel" "NotificationChannel" NOT NULL DEFAULT 'WHATSAPP',
    "template" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Setting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Setting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "IdSequence" (
    "prefix" TEXT NOT NULL,
    "lastVal" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IdSequence_pkey" PRIMARY KEY ("prefix")
);

-- CreateIndex
CREATE UNIQUE INDEX "Department_name_key" ON "Department"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Department_code_key" ON "Department"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Employee_employeeId_key" ON "Employee"("employeeId");

-- CreateIndex
CREATE INDEX "Employee_department_idx" ON "Employee"("department");

-- CreateIndex
CREATE UNIQUE INDEX "Asset_number_key" ON "Asset"("number");

-- CreateIndex
CREATE UNIQUE INDEX "Asset_iccid_key" ON "Asset"("iccid");

-- CreateIndex
CREATE UNIQUE INDEX "Asset_imei_key" ON "Asset"("imei");

-- CreateIndex
CREATE INDEX "Asset_type_status_idx" ON "Asset"("type", "status");

-- CreateIndex
CREATE INDEX "Asset_holderId_idx" ON "Asset"("holderId");

-- CreateIndex
CREATE INDEX "Asset_department_idx" ON "Asset"("department");

-- CreateIndex
CREATE INDEX "Assignment_assetId_returnedAt_idx" ON "Assignment"("assetId", "returnedAt");

-- CreateIndex
CREATE INDEX "Assignment_employeeId_idx" ON "Assignment"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "Handover_token_key" ON "Handover"("token");

-- CreateIndex
CREATE INDEX "Handover_assetId_state_idx" ON "Handover"("assetId", "state");

-- CreateIndex
CREATE INDEX "Handover_expiresAt_idx" ON "Handover"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "HandoverBatch_token_key" ON "HandoverBatch"("token");

-- CreateIndex
CREATE UNIQUE INDEX "HandoverItem_batchId_assetId_key" ON "HandoverItem"("batchId", "assetId");

-- CreateIndex
CREATE UNIQUE INDEX "TransferSession_releaseHandoverId_key" ON "TransferSession"("releaseHandoverId");

-- CreateIndex
CREATE UNIQUE INDEX "TransferSession_receiveHandoverId_key" ON "TransferSession"("receiveHandoverId");

-- CreateIndex
CREATE UNIQUE INDEX "CapabilityToken_tokenHash_key" ON "CapabilityToken"("tokenHash");

-- CreateIndex
CREATE INDEX "CapabilityToken_employeeId_scope_idx" ON "CapabilityToken"("employeeId", "scope");

-- CreateIndex
CREATE INDEX "ActivityLog_ts_idx" ON "ActivityLog"("ts");

-- CreateIndex
CREATE INDEX "ActivityLog_assetId_idx" ON "ActivityLog"("assetId");

-- CreateIndex
CREATE INDEX "ActivityLog_action_idx" ON "ActivityLog"("action");

-- CreateIndex
CREATE INDEX "Bill_month_idx" ON "Bill"("month");

-- CreateIndex
CREATE INDEX "BillLine_billId_category_idx" ON "BillLine"("billId", "category");

-- CreateIndex
CREATE UNIQUE INDEX "ColumnMapping_provider_key" ON "ColumnMapping"("provider");

-- CreateIndex
CREATE INDEX "Reminder_assetId_stage_idx" ON "Reminder"("assetId", "stage");

-- CreateIndex
CREATE INDEX "Reminder_employeeId_idx" ON "Reminder"("employeeId");

-- CreateIndex
CREATE INDEX "Notification_status_createdAt_idx" ON "Notification"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_holderId_fkey" FOREIGN KEY ("holderId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Handover" ADD CONSTRAINT "Handover_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Handover" ADD CONSTRAINT "Handover_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "HandoverBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HandoverItem" ADD CONSTRAINT "HandoverItem_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "HandoverBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HandoverItem" ADD CONSTRAINT "HandoverItem_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransferSession" ADD CONSTRAINT "TransferSession_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransferSession" ADD CONSTRAINT "TransferSession_fromEmployeeId_fkey" FOREIGN KEY ("fromEmployeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransferSession" ADD CONSTRAINT "TransferSession_releaseHandoverId_fkey" FOREIGN KEY ("releaseHandoverId") REFERENCES "Handover"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransferSession" ADD CONSTRAINT "TransferSession_receiveHandoverId_fkey" FOREIGN KEY ("receiveHandoverId") REFERENCES "Handover"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CapabilityToken" ADD CONSTRAINT "CapabilityToken_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillLine" ADD CONSTRAINT "BillLine_billId_fkey" FOREIGN KEY ("billId") REFERENCES "Bill"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillLine" ADD CONSTRAINT "BillLine_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reminder" ADD CONSTRAINT "Reminder_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reminder" ADD CONSTRAINT "Reminder_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Append-only enforcement for ActivityLog (Rule 2)
CREATE OR REPLACE FUNCTION prevent_activity_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'ActivityLog is append-only: % operations are forbidden', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER activity_log_no_update
  BEFORE UPDATE ON "ActivityLog"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_activity_log_mutation();

CREATE TRIGGER activity_log_no_delete
  BEFORE DELETE ON "ActivityLog"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_activity_log_mutation();


