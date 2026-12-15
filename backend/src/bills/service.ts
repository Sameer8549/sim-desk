import {
  AssetStatus,
  AssetType,
  BillLineCategory,
  BillStatus,
  SavingStatus,
  type Prisma,
  type PrismaClient,
} from "@prisma/client";
import { maskNumber } from "../lib/masking.js";
import {
  BILL_NO_USAGE_BANNER,
  extractIccid,
  normalizeLast10Digits,
  type BillPreviewPayload,
  type ParsedBillRow,
  type SupportedBillExtension,
} from "./constants.js";
import {
  applyColumnMapping,
  extractPdfLines,
  extractSpreadsheetTable,
  extractTableFromPdfLines,
  parseBillBuffer,
  type ColumnSelection,
  type OcrExtractFn,
} from "./parser.js";
import { readStoredBillFile } from "./storage.js";

export class BillServiceError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

function getExtensionFromFileName(fileName: string): SupportedBillExtension {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".pdf")) return ".pdf";
  if (lower.endsWith(".xlsx")) return ".xlsx";
  if (lower.endsWith(".xls")) return ".xls";
  if (lower.endsWith(".ods")) return ".ods";
  return ".csv";
}

/** Parses an uploaded bill in READING state and transitions it to PARSED, NEEDS_MAPPING, SCANNED, or FAILED. */
export async function processBillParsing(
  prisma: PrismaClient,
  billId: string,
  options: {
    uploadDir: string;
    enableOcr?: boolean;
    ocrExtract?: OcrExtractFn;
    actor?: string;
  },
) {
  const bill = await prisma.bill.findUnique({ where: { id: billId } });
  if (!bill) {
    throw new BillServiceError(404, "Bill not found.");
  }
  if (!bill.storagePath) {
    throw new BillServiceError(400, "Bill file is missing from storage.");
  }

  const buffer = await readStoredBillFile(options.uploadDir, bill.storagePath);
  const ext = getExtensionFromFileName(bill.fileName);

  let savedMapping: ColumnSelection | null = null;
  let columnMappingId: string | null = null;
  if (bill.provider) {
    const existingMap = await prisma.columnMapping.findUnique({
      where: { provider: bill.provider },
    });
    if (existingMap) {
      savedMapping = {
        numberColumn: existingMap.numberColumn,
        amountColumn: existingMap.amountColumn,
        planColumn: existingMap.planColumn,
        taxColumn: existingMap.taxColumn,
      };
      columnMappingId = existingMap.id;
    }
  }

  const result = await parseBillBuffer({
    extension: ext,
    buffer,
    savedMapping,
    enableOcr: options.enableOcr,
    ocrExtract: options.ocrExtract,
  });

  if (result.kind === "SCANNED") {
    return prisma.$transaction(async (tx) => {
      const updated = await tx.bill.update({
        where: { id: bill.id },
        data: {
          status: BillStatus.SCANNED,
          statusMessage: result.message,
        },
      });
      await tx.activityLog.create({
        data: {
          action: "Bill scan detected",
          assetRef: "—",
          details: `Bill ${bill.fileName} (${bill.month}) has no selectable text layer (SCANNED)`,
          actor: options.actor ?? "System",
        },
      });
      return updated;
    });
  }

  if (result.kind === "FAILED") {
    return prisma.bill.update({
      where: { id: bill.id },
      data: {
        status: BillStatus.FAILED,
        statusMessage: result.message,
      },
    });
  }

  if (result.kind === "NEEDS_MAPPING") {
    return prisma.bill.update({
      where: { id: bill.id },
      data: {
        status: BillStatus.NEEDS_MAPPING,
        statusMessage: result.message,
        previewRows: result.preview as unknown as Prisma.InputJsonValue,
      },
    });
  }

  return prisma.bill.update({
    where: { id: bill.id },
    data: {
      status: BillStatus.PARSED,
      statusMessage: result.ocrUsed ? "Parsed using optional OCR" : null,
      ocrUsed: result.ocrUsed,
      columnMappingId,
      previewRows: result.preview as unknown as Prisma.InputJsonValue,
      parsedRows: result.parsedRows as unknown as Prisma.InputJsonValue,
      lineCount: result.parsedRows.length,
      totalBilled: result.totalBilled,
    },
  });
}

/** Saves column mapping (optionally keyed by provider for future reuse) and re-parses the bill. */
export async function applyManualBillMapping(
  prisma: PrismaClient,
  billId: string,
  options: {
    uploadDir: string;
    provider?: string;
    numberColumn: string;
    amountColumn: string;
    planColumn?: string | null;
    taxColumn?: string | null;
    actor: string;
  },
) {
  const bill = await prisma.bill.findUnique({ where: { id: billId } });
  if (!bill) {
    throw new BillServiceError(404, "Bill not found.");
  }
  if (!bill.storagePath) {
    throw new BillServiceError(400, "Bill file is missing from storage.");
  }

  const buffer = await readStoredBillFile(options.uploadDir, bill.storagePath);
  const ext = getExtensionFromFileName(bill.fileName);

  let table: { headers: string[]; rows: string[][] };
  if (ext === ".pdf") {
    const pdf = await extractPdfLines(buffer);
    table = extractTableFromPdfLines(pdf.lines);
  } else {
    table = extractSpreadsheetTable(buffer);
  }

  if (
    !table.headers.includes(options.numberColumn) ||
    !table.headers.includes(options.amountColumn)
  ) {
    throw new BillServiceError(
      400,
      "Selected numberColumn or amountColumn does not exist in the uploaded bill headers.",
    );
  }

  const selection: ColumnSelection = {
    numberColumn: options.numberColumn,
    amountColumn: options.amountColumn,
    planColumn: options.planColumn ?? null,
    taxColumn: options.taxColumn ?? null,
  };

  const parsedRows = applyColumnMapping(table.headers, table.rows, selection);
  if (parsedRows.length === 0) {
    throw new BillServiceError(400, "No valid lines could be parsed with the selected columns.");
  }

  const totalBilled =
    Math.round(parsedRows.reduce((sum, r) => sum + r.billedAmount, 0) * 100) / 100;
  const providerName = (options.provider ?? bill.provider)?.trim() || null;

  const preview: BillPreviewPayload = {
    headers: table.headers,
    rows: table.rows.slice(0, 10),
    suggested: {
      numberColumn: selection.numberColumn,
      amountColumn: selection.amountColumn,
      planColumn: selection.planColumn ?? null,
      taxColumn: selection.taxColumn ?? null,
    },
    confident: true,
  };

  return prisma.$transaction(async (tx) => {
    let mappingId: string | null = null;
    if (providerName) {
      const saved = await tx.columnMapping.upsert({
        where: { provider: providerName },
        update: {
          numberColumn: selection.numberColumn,
          amountColumn: selection.amountColumn,
          planColumn: selection.planColumn ?? null,
          taxColumn: selection.taxColumn ?? null,
        },
        create: {
          provider: providerName,
          numberColumn: selection.numberColumn,
          amountColumn: selection.amountColumn,
          planColumn: selection.planColumn ?? null,
          taxColumn: selection.taxColumn ?? null,
        },
      });
      mappingId = saved.id;
    }

    const updated = await tx.bill.update({
      where: { id: bill.id },
      data: {
        provider: providerName,
        columnMappingId: mappingId,
        status: BillStatus.PARSED,
        statusMessage: null,
        previewRows: preview as unknown as Prisma.InputJsonValue,
        parsedRows: parsedRows as unknown as Prisma.InputJsonValue,
        lineCount: parsedRows.length,
        totalBilled,
      },
    });

    await tx.activityLog.create({
      data: {
        action: "Column mapping saved",
        assetRef: "—",
        details: `Saved column mapping for ${bill.fileName}${providerName ? ` (${providerName})` : ""}: number=${selection.numberColumn}, amount=${selection.amountColumn}`,
        actor: options.actor,
      },
    });

    return updated;
  });
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Compares a PARSED/COMPARED bill against registered SIMs (normalized to last 10 digits)
 * and computes 3-month averages, exceptions, and PENDING/REALISED savings.
 * Never alters Asset.status.
 */
export async function compareBillWithInventory(
  prisma: PrismaClient,
  billId: string,
  actor: string,
  now: Date = new Date(),
) {
  const bill = await prisma.bill.findUnique({ where: { id: billId } });
  if (!bill) {
    throw new BillServiceError(404, "Bill not found.");
  }
  if (bill.status !== BillStatus.PARSED && bill.status !== BillStatus.COMPARED) {
    throw new BillServiceError(
      409,
      `Bill in state ${bill.status} cannot be compared yet. Complete parsing or column mapping first.`,
    );
  }

  const parsedRows = Array.isArray(bill.parsedRows)
    ? (bill.parsedRows as unknown as ParsedBillRow[])
    : [];
  if (parsedRows.length === 0) {
    throw new BillServiceError(400, "Bill has no parsed rows to compare.");
  }

  const simAssets = await prisma.asset.findMany({
    where: { type: AssetType.SIM },
    include: {
      holder: {
        select: { id: true, name: true, employeeId: true, department: true },
      },
    },
  });

  const simByLast10 = new Map<string, (typeof simAssets)[number]>();
  const simByIccid = new Map<string, (typeof simAssets)[number]>();
  for (const sim of simAssets) {
    const norm = normalizeLast10Digits(sim.number);
    if (norm) simByLast10.set(norm, sim);
    if (sim.iccid) simByIccid.set(sim.iccid.replace(/\D/g, ""), sim);
  }

  // Load up to the last 3 distinct prior months of compared lines for 3-month average detection
  const historicalLines = await prisma.billLine.findMany({
    where: {
      bill: {
        status: BillStatus.COMPARED,
        month: { lt: bill.month },
      },
    },
    include: {
      bill: { select: { month: true } },
    },
    orderBy: { bill: { month: "desc" } },
  });

  const historyByKey = new Map<string, Array<{ month: string; amount: number }>>();
  for (const h of historicalLines) {
    const key = h.assetId ?? h.normalizedNumber ?? normalizeLast10Digits(h.rawNumber);
    if (!key) continue;
    const arr = historyByKey.get(key) ?? [];
    // Keep up to 3 distinct prior months per SIM/number
    if (!arr.some((entry) => entry.month === h.bill.month) && arr.length < 3) {
      arr.push({ month: h.bill.month, amount: Number(h.billedAmount) });
      historyByKey.set(key, arr);
    }
  }

  function getThreeMonthAverage(assetId: string | null, norm: string | null): number | null {
    const key = assetId ?? norm;
    if (!key) return null;
    const entries = historyByKey.get(key);
    if (!entries || entries.length === 0) return null;
    const sum = entries.reduce((acc, e) => acc + e.amount, 0);
    return roundMoney(sum / entries.length);
  }

  const chargedTotalByKey = new Map<string, number>();
  const occurrenceCountByKey = new Map<string, number>();
  for (const row of parsedRows) {
    const norm = row.normalizedNumber ?? normalizeLast10Digits(row.rawNumber);
    const iccid = extractIccid(row.rawNumber);
    const sim =
      (norm ? simByLast10.get(norm) : undefined) ?? (iccid ? simByIccid.get(iccid) : undefined);
    const key = sim?.id ?? norm ?? row.rawNumber;
    if (row.billedAmount > 0) {
      occurrenceCountByKey.set(key, (occurrenceCountByKey.get(key) ?? 0) + 1);
      chargedTotalByKey.set(key, roundMoney((chargedTotalByKey.get(key) ?? 0) + row.billedAmount));
    }
  }

  const seenOccurrenceByKey = new Map<string, number>();
  const matchedAssetIds = new Set<string>();

  type ComputedLine = {
    lineNumber: number;
    rawNumber: string;
    normalizedNumber: string | null;
    planText: string | null;
    assetId: string | null;
    billedAmount: number;
    expectedAmount: number;
    taxAmount: number | null;
    category: BillLineCategory;
    reason: string;
    uncertain: boolean;
    pendingSaving?: {
      assetId: string | null;
      normalizedNumber: string;
      reason: string;
      monthlyAmount: number;
    };
  };

  const computedLines: ComputedLine[] = [];

  for (const row of parsedRows) {
    const norm = row.normalizedNumber ?? normalizeLast10Digits(row.rawNumber);
    const iccid = extractIccid(row.rawNumber);
    const sim =
      (norm ? simByLast10.get(norm) : undefined) ?? (iccid ? simByIccid.get(iccid) : undefined);

    if (!sim) {
      const nKey = norm ?? row.rawNumber.replace(/\D/g, "");
      computedLines.push({
        lineNumber: row.lineNumber,
        rawNumber: row.rawNumber,
        normalizedNumber: norm,
        planText: row.planText ?? null,
        assetId: null,
        billedAmount: row.billedAmount,
        expectedAmount: 0,
        taxAmount: row.taxAmount ?? null,
        category: BillLineCategory.UNMATCHED,
        reason: "Not in inventory",
        uncertain: true,
        ...(row.billedAmount > 0 && nKey
          ? {
              pendingSaving: {
                assetId: null,
                normalizedNumber: nKey,
                reason: "Not in inventory",
                monthlyAmount: row.billedAmount,
              },
            }
          : {}),
      });
      continue;
    }

    matchedAssetIds.add(sim.id);
    const key = sim.id;
    const occIndex = (seenOccurrenceByKey.get(key) ?? 0) + 1;
    seenOccurrenceByKey.set(key, occIndex);
    const totalOcc = occurrenceCountByKey.get(key) ?? 0;

    const planExpected = sim.charge !== null && sim.charge !== undefined ? Number(sim.charge) : 0;
    const normOrSim = norm ?? normalizeLast10Digits(sim.number) ?? sim.id;

    // Duplicate charge on 2nd+ charged occurrence for the same SIM
    if (row.billedAmount > 0 && totalOcc >= 2 && occIndex >= 2) {
      computedLines.push({
        lineNumber: row.lineNumber,
        rawNumber: row.rawNumber,
        normalizedNumber: norm,
        planText: row.planText ?? null,
        assetId: sim.id,
        billedAmount: row.billedAmount,
        expectedAmount: 0,
        taxAmount: row.taxAmount ?? null,
        category: BillLineCategory.EXCEPTION,
        reason: "Duplicate charge",
        uncertain: true,
        pendingSaving: {
          assetId: sim.id,
          normalizedNumber: normOrSim,
          reason: "Duplicate charge",
          monthlyAmount: row.billedAmount,
        },
      });
      continue;
    }

    // Idle SIM (INACTIVE, LOST, or DAMAGED) still being billed
    if (
      (sim.status === AssetStatus.INACTIVE ||
        sim.status === AssetStatus.LOST ||
        sim.status === AssetStatus.DAMAGED) &&
      row.billedAmount > 0
    ) {
      computedLines.push({
        lineNumber: row.lineNumber,
        rawNumber: row.rawNumber,
        normalizedNumber: norm,
        planText: row.planText ?? null,
        assetId: sim.id,
        billedAmount: row.billedAmount,
        expectedAmount: 0,
        taxAmount: row.taxAmount ?? null,
        category: BillLineCategory.EXCEPTION,
        reason: "Billed while idle",
        uncertain: true,
        pendingSaving: {
          assetId: sim.id,
          normalizedNumber: normOrSim,
          reason: "Billed while idle",
          monthlyAmount: row.billedAmount,
        },
      });
      continue;
    }

    // AVAILABLE SIM in drawer being billed -> Unexpected charge
    if (sim.status === AssetStatus.AVAILABLE && row.billedAmount > 0) {
      computedLines.push({
        lineNumber: row.lineNumber,
        rawNumber: row.rawNumber,
        normalizedNumber: norm,
        planText: row.planText ?? null,
        assetId: sim.id,
        billedAmount: row.billedAmount,
        expectedAmount: 0,
        taxAmount: row.taxAmount ?? null,
        category: BillLineCategory.EXCEPTION,
        reason: "Unexpected charge",
        uncertain: true,
        pendingSaving: {
          assetId: sim.id,
          normalizedNumber: normOrSim,
          reason: "Unexpected charge",
          monthlyAmount: row.billedAmount,
        },
      });
      continue;
    }

    // Issued SIM: check Unusually high (vs plan charge and 3-month average) or Wrong amount
    const avg3 = getThreeMonthAverage(sim.id, norm);
    const highVsPlan = planExpected > 0 && row.billedAmount >= planExpected * 1.25;
    const highVsAvg = avg3 !== null && avg3 > 0 && row.billedAmount >= avg3 * 1.25;

    if (row.billedAmount > planExpected && (highVsPlan || highVsAvg)) {
      const excess = roundMoney(row.billedAmount - planExpected);
      computedLines.push({
        lineNumber: row.lineNumber,
        rawNumber: row.rawNumber,
        normalizedNumber: norm,
        planText: row.planText ?? null,
        assetId: sim.id,
        billedAmount: row.billedAmount,
        expectedAmount: planExpected,
        taxAmount: row.taxAmount ?? null,
        category: BillLineCategory.EXCEPTION,
        reason: "Unusually high",
        uncertain: true,
        ...(excess > 0
          ? {
              pendingSaving: {
                assetId: sim.id,
                normalizedNumber: normOrSim,
                reason: "Unusually high",
                monthlyAmount: excess,
              },
            }
          : {}),
      });
      continue;
    }

    if (planExpected > 0 && Math.abs(row.billedAmount - planExpected) > 1) {
      const excess = roundMoney(Math.max(0, row.billedAmount - planExpected));
      computedLines.push({
        lineNumber: row.lineNumber,
        rawNumber: row.rawNumber,
        normalizedNumber: norm,
        planText: row.planText ?? null,
        assetId: sim.id,
        billedAmount: row.billedAmount,
        expectedAmount: planExpected,
        taxAmount: row.taxAmount ?? null,
        category: BillLineCategory.EXCEPTION,
        reason: "Wrong amount",
        uncertain: true,
        ...(excess > 0
          ? {
              pendingSaving: {
                assetId: sim.id,
                normalizedNumber: normOrSim,
                reason: "Wrong amount",
                monthlyAmount: excess,
              },
            }
          : {}),
      });
      continue;
    }

    computedLines.push({
      lineNumber: row.lineNumber,
      rawNumber: row.rawNumber,
      normalizedNumber: norm,
      planText: row.planText ?? null,
      assetId: sim.id,
      billedAmount: row.billedAmount,
      expectedAmount: planExpected,
      taxAmount: row.taxAmount ?? null,
      category: BillLineCategory.MATCHED,
      reason: row.billedAmount === 0 ? "Quiet but billed" : "Matched",
      uncertain: false,
    });
  }

  // Registered ISSUED SIMs with expected charge > 0 missing from the bill -> "Registered but not billed"
  let nextLineNo = computedLines.length + 1;
  for (const sim of simAssets) {
    if (sim.status !== AssetStatus.ISSUED) continue;
    if (matchedAssetIds.has(sim.id)) continue;
    const expected = sim.charge !== null && sim.charge !== undefined ? Number(sim.charge) : 0;
    if (expected <= 0) continue;

    const norm = normalizeLast10Digits(sim.number);
    computedLines.push({
      lineNumber: nextLineNo++,
      rawNumber: sim.number ?? sim.id,
      normalizedNumber: norm,
      planText: sim.plan ?? null,
      assetId: sim.id,
      billedAmount: 0,
      expectedAmount: expected,
      taxAmount: null,
      category: BillLineCategory.EXCEPTION,
      reason: "Registered but not billed",
      uncertain: true,
    });
  }

  const totalBilled = roundMoney(computedLines.reduce((acc, l) => acc + l.billedAmount, 0));
  const totalExpected = roundMoney(computedLines.reduce((acc, l) => acc + l.expectedAmount, 0));

  const comparisonResult = await prisma.$transaction(async (tx) => {
    // Re-comparison cleanup scoped strictly to this bill
    await tx.saving.deleteMany({
      where: { billId: bill.id, status: SavingStatus.PENDING },
    });
    await tx.billLine.deleteMany({
      where: { billId: bill.id },
    });

    const createdLines = [];
    const createdSavings = [];

    for (const line of computedLines) {
      const createdLine = await tx.billLine.create({
        data: {
          billId: bill.id,
          lineNumber: line.lineNumber,
          rawNumber: line.rawNumber,
          normalizedNumber: line.normalizedNumber,
          planText: line.planText,
          assetId: line.assetId,
          billedAmount: line.billedAmount,
          expectedAmount: line.expectedAmount,
          taxAmount: line.taxAmount,
          category: line.category,
          reason: line.reason,
          uncertain: line.uncertain,
        },
        include: {
          asset: {
            select: {
              id: true,
              status: true,
              operator: true,
              plan: true,
              holder: { select: { id: true, name: true, department: true } },
            },
          },
        },
      });
      createdLines.push(createdLine);

      if (line.pendingSaving) {
        const saving = await tx.saving.create({
          data: {
            billId: bill.id,
            billLineId: createdLine.id,
            assetId: line.pendingSaving.assetId,
            normalizedNumber: line.pendingSaving.normalizedNumber,
            month: bill.month,
            reason: line.pendingSaving.reason,
            monthlyAmount: line.pendingSaving.monthlyAmount,
            status: SavingStatus.PENDING,
          },
        });
        createdSavings.push(saving);
      }
    }

    // Transition prior PENDING savings to REALISED when the new month's bill confirms the charge is gone
    const priorPending = await tx.saving.findMany({
      where: {
        status: SavingStatus.PENDING,
        month: { lt: bill.month },
      },
    });

    const realisedSavings = [];
    const newLinesByAssetOrNorm = new Map<
      string,
      { count: number; totalBilled: number; expected: number }
    >();
    for (const line of computedLines) {
      const k = line.assetId ?? line.normalizedNumber ?? line.rawNumber;
      const cur = newLinesByAssetOrNorm.get(k) ?? { count: 0, totalBilled: 0, expected: 0 };
      if (line.billedAmount > 0) cur.count += 1;
      cur.totalBilled = roundMoney(cur.totalBilled + line.billedAmount);
      cur.expected = Math.max(cur.expected, line.expectedAmount);
      newLinesByAssetOrNorm.set(k, cur);
    }

    for (const ps of priorPending) {
      const lookupByAsset = ps.assetId ? newLinesByAssetOrNorm.get(ps.assetId) : undefined;
      const lookupByNum = newLinesByAssetOrNorm.get(ps.normalizedNumber);
      const info = lookupByAsset ?? lookupByNum;

      let chargeGone = false;
      if (ps.reason === "Duplicate charge") {
        chargeGone = !info || info.count <= 1;
      } else if (ps.reason === "Unusually high" || ps.reason === "Wrong amount") {
        chargeGone =
          !info ||
          info.totalBilled === 0 ||
          (info.expected > 0 && info.totalBilled <= info.expected + 1);
      } else {
        // "Billed while idle", "Unexpected charge", "Not in inventory"
        chargeGone = !info || info.totalBilled <= 0;
      }

      if (chargeGone) {
        const updatedSaving = await tx.saving.update({
          where: { id: ps.id },
          data: {
            status: SavingStatus.REALISED,
            realisedBillId: bill.id,
            realisedMonth: bill.month,
            realisedAt: now,
          },
        });
        realisedSavings.push(updatedSaving);

        await tx.activityLog.create({
          data: {
            action: "Saving realised",
            assetId: ps.assetId,
            assetRef: ps.assetId ?? "—",
            details: `Charge from ${ps.month} (${ps.reason}, ₹${Number(ps.monthlyAmount)}) confirmed gone in ${bill.month}; saving REALISED`,
            actor: actor,
          },
        });
      }
    }

    const updatedBill = await tx.bill.update({
      where: { id: bill.id },
      data: {
        status: BillStatus.COMPARED,
        totalBilled,
        totalExpected,
        lineCount: createdLines.length,
        comparedAt: now,
      },
    });

    await tx.activityLog.create({
      data: {
        action: "Bill compared",
        assetRef: "—",
        details: `Compared ${bill.fileName} (${bill.month}): ${createdLines.length} lines, billed ₹${totalBilled}, expected ₹${totalExpected}`,
        actor,
      },
    });

    return {
      bill: updatedBill,
      lines: createdLines,
      createdSavings,
      realisedSavings,
    };
  });

  const matchedCount = comparisonResult.lines.filter(
    (l) => l.category === BillLineCategory.MATCHED,
  ).length;
  const unmatchedCount = comparisonResult.lines.filter(
    (l) => l.category === BillLineCategory.UNMATCHED,
  ).length;
  const exceptionCount = comparisonResult.lines.filter(
    (l) => l.category === BillLineCategory.EXCEPTION,
  ).length;

  return {
    bill: comparisonResult.bill,
    summary: {
      totalBilled,
      totalExpected,
      difference: roundMoney(totalBilled - totalExpected),
      lineCount: comparisonResult.lines.length,
      matchedCount,
      unmatchedCount,
      exceptionCount,
      pendingSavingsCreated: comparisonResult.createdSavings.length,
      savingsRealisedCount: comparisonResult.realisedSavings.length,
    },
    lines: comparisonResult.lines.map(serializeBillLine),
    createdSavings: comparisonResult.createdSavings.map(serializeSaving),
    realisedSavings: comparisonResult.realisedSavings.map(serializeSaving),
    banner: BILL_NO_USAGE_BANNER,
  };
}

/** Formats a BillLine for API responses with masked number and "Verify manually" indicator. */
export function serializeBillLine(line: {
  id: string;
  billId: string;
  lineNumber: number;
  rawNumber: string;
  normalizedNumber: string | null;
  planText: string | null;
  assetId: string | null;
  billedAmount: unknown;
  expectedAmount: unknown;
  taxAmount: unknown;
  category: BillLineCategory;
  reason: string | null;
  uncertain: boolean;
  manualNote: string | null;
  reviewedAt: Date | null;
  reviewedBy: string | null;
  verified: boolean;
  verifiedAt: Date | null;
  verifiedBy: string | null;
  asset?: {
    id: string;
    status: AssetStatus;
    operator: string | null;
    plan: string | null;
    holder?: { id: string; name: string; department: string } | null;
  } | null;
}) {
  const billed = Number(line.billedAmount);
  const expected = Number(line.expectedAmount);
  return {
    id: line.id,
    billId: line.billId,
    lineNumber: line.lineNumber,
    number:
      maskNumber(line.normalizedNumber ?? line.rawNumber) ?? maskNumber(line.rawNumber) ?? "••••",
    planText: line.planText,
    assetId: line.assetId,
    assetStatus: line.asset?.status ?? null,
    employee: line.asset?.holder?.name ?? "—",
    department: line.asset?.holder?.department ?? "—",
    billedAmount: billed,
    expectedAmount: expected,
    difference: Math.round((billed - expected) * 100) / 100,
    taxAmount:
      line.taxAmount !== null && line.taxAmount !== undefined ? Number(line.taxAmount) : null,
    category: line.category,
    reason: line.reason,
    uncertain: line.uncertain,
    actionHint: line.uncertain ? "Verify manually" : null,
    manualNote: line.manualNote,
    reviewedAt: line.reviewedAt?.toISOString() ?? null,
    reviewedBy: line.reviewedBy,
    verified: line.verified,
    verifiedAt: line.verifiedAt?.toISOString() ?? null,
    verifiedBy: line.verifiedBy,
  };
}

/** Formats a Saving record for API responses with masked number. */
export function serializeSaving(saving: {
  id: string;
  billId: string;
  billLineId: string | null;
  assetId: string | null;
  normalizedNumber: string;
  month: string;
  reason: string;
  monthlyAmount: unknown;
  status: SavingStatus;
  realisedBillId: string | null;
  realisedMonth: string | null;
  realisedAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: saving.id,
    billId: saving.billId,
    billLineId: saving.billLineId,
    assetId: saving.assetId,
    number: maskNumber(saving.normalizedNumber) ?? "••••",
    month: saving.month,
    reason: saving.reason,
    monthlyAmount: Number(saving.monthlyAmount),
    status: saving.status,
    realisedBillId: saving.realisedBillId,
    realisedMonth: saving.realisedMonth,
    realisedAt: saving.realisedAt?.toISOString() ?? null,
    createdAt: saving.createdAt.toISOString(),
  };
}
