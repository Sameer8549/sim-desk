import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import * as XLSX from "xlsx";
import {
  extractIccid,
  normalizeLast10Digits,
  type BillPreviewPayload,
  type ParsedBillRow,
  type SupportedBillExtension,
} from "./constants.js";

export type OcrExtractFn = (buffer: Buffer) => Promise<string>;

export interface ColumnSelection {
  numberColumn: string;
  amountColumn: string;
  planColumn?: string | null;
  taxColumn?: string | null;
}

export type ParseBillResult =
  | {
      kind: "PARSED";
      parsedRows: ParsedBillRow[];
      preview: BillPreviewPayload;
      totalBilled: number;
      ocrUsed: boolean;
    }
  | {
      kind: "NEEDS_MAPPING";
      preview: BillPreviewPayload;
      message: string;
    }
  | {
      kind: "SCANNED";
      message: string;
    }
  | {
      kind: "FAILED";
      message: string;
    };

function parseAmountValue(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[₹$,\s]/g, "").trim();
  if (!cleaned) return null;
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : null;
}

function looksLikePhoneOrIccid(raw: string | undefined): boolean {
  if (!raw) return false;
  return normalizeLast10Digits(raw) !== null || extractIccid(raw) !== null;
}

function isLikelyHeaderRow(row: string[]): boolean {
  if (row.length < 2) return false;
  const nonEmpty = row.map((c) => c.trim()).filter(Boolean);
  if (nonEmpty.length < 2) return false;
  const headerKeywords =
    /mobile|phone|number|msisdn|iccid|sim|service|amount|charge|total|plan|tax|gst|line|description|sub.?total|fee/i;
  if (nonEmpty.some((cell) => headerKeywords.test(cell))) return true;
  // Treat first row as headers if none of the cells look like a 10-digit phone number
  return !nonEmpty.some((cell) => looksLikePhoneOrIccid(cell));
}

/** Extracts raw header list and string matrix from CSV, XLSX, XLS, or ODS buffers. */
export function extractSpreadsheetTable(buffer: Buffer): {
  headers: string[];
  rows: string[][];
} {
  const workbook = XLSX.read(buffer, { type: "buffer", raw: false });
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" });
    const cleaned = matrix
      .map((row) => row.map((cell) => String(cell ?? "").trim()))
      .filter((row) => row.some((cell) => cell.length > 0));
    if (cleaned.length === 0) continue;

    const firstRow = cleaned[0]!;
    if (isLikelyHeaderRow(firstRow) && cleaned.length >= 2) {
      const headers = firstRow.map((h, i) => (h.length > 0 ? h : `Column ${i + 1}`));
      const rows = cleaned.slice(1).map((r) => headers.map((_, i) => r[i] ?? ""));
      return { headers, rows };
    }

    const colCount = Math.max(...cleaned.map((r) => r.length));
    const headers = Array.from({ length: colCount }, (_, i) => `Column ${i + 1}`);
    const rows = cleaned.map((r) => headers.map((_, i) => r[i] ?? ""));
    return { headers, rows };
  }

  return { headers: [], rows: [] };
}

/** Extracts lines grouped by geometric Y-coordinate from a PDF buffer using pdfjs-dist. */
export async function extractPdfLines(buffer: Buffer): Promise<{
  lines: string[];
  passwordProtected: boolean;
}> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const require = createRequire(import.meta.url);
  try {
    const workerPath = require.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;
  } catch {
    // Fallback if worker resolution is unnecessary in in-process mode
  }

  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useWorkerFetch: false,
    disableFontFace: true,
    verbosity: 0,
  });

  let doc;
  try {
    doc = await loadingTask.promise;
  } catch (err) {
    const name = (err as { name?: string })?.name ?? "";
    const msg = err instanceof Error ? err.message.toLowerCase() : "";
    if (name === "PasswordException" || msg.includes("password")) {
      return { lines: [], passwordProtected: true };
    }
    throw err;
  }

  const allLines: string[] = [];

  try {
    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      const page = await doc.getPage(pageNum);
      const textContent = await page.getTextContent();

      type PositionedItem = { str: string; x: number; y: number };
      const items: PositionedItem[] = [];

      for (const rawItem of textContent.items) {
        if (
          typeof rawItem === "object" &&
          rawItem !== null &&
          "str" in rawItem &&
          "transform" in rawItem
        ) {
          const typed = rawItem as { str: string; transform: number[] };
          const text = typed.str.trim();
          if (text.length === 0) continue;
          items.push({
            str: text,
            x: Number(typed.transform[4] ?? 0),
            y: Number(typed.transform[5] ?? 0),
          });
        }
      }

      // Group items sharing approximately the same vertical Y coordinate (+/- 3pt)
      const groups: Array<{ y: number; items: PositionedItem[] }> = [];
      for (const item of items) {
        const existing = groups.find((g) => Math.abs(g.y - item.y) <= 3.0);
        if (existing) {
          existing.items.push(item);
        } else {
          groups.push({ y: item.y, items: [item] });
        }
      }

      groups.sort((a, b) => b.y - a.y);

      for (const group of groups) {
        group.items.sort((a, b) => a.x - b.x);
        const line = group.items
          .map((it) => it.str)
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        if (line.length > 0) {
          allLines.push(line);
        }
      }
    }
  } finally {
    await loadingTask.destroy();
  }

  return { lines: allLines, passwordProtected: false };
}

/** Parses grouped PDF text lines into a structured table when line items contain phone/ICCID + amount. */
export function extractTableFromPdfLines(lines: string[]): {
  headers: string[];
  rows: string[][];
} {
  const rows: string[][] = [];

  for (const line of lines) {
    // Skip obvious invoice summary totals lines
    if (/^(grand\s+)?total\b|^invoice\s+total\b|^subtotal\b/i.test(line)) {
      continue;
    }

    const iccidMatch = line.match(/\b(89\d{17,18})\b/);
    const phoneMatch = line.match(/(?:\+?91[\s-]?)?([6-9]\d{4}[\s-]?\d{5}|\d{10})\b/);
    const rawNum = iccidMatch?.[1] ?? phoneMatch?.[0]?.replace(/\s+/g, " ").trim();
    if (!rawNum || !looksLikePhoneOrIccid(rawNum)) {
      continue;
    }

    // Remove the matched number before scanning trailing monetary amounts on the line
    const withoutNum = line.replace(rawNum, " ").trim();
    const amountMatches = withoutNum.match(/(?:₹|INR|Rs\.?)?\s*-?\d[\d,]*(?:\.\d{1,2})?/gi) ?? [];
    const numericAmounts = amountMatches
      .map((m) => {
        const cleaned = m.replace(/[^\d.-]/g, "");
        if (!cleaned) return null;
        // Avoid accidentally picking tax % integers like "18" if decimals or currency markers exist
        const val = Number(cleaned);
        return Number.isFinite(val)
          ? { raw: cleaned, val, hasDecimal: cleaned.includes(".") }
          : null;
      })
      .filter((x): x is { raw: string; val: number; hasDecimal: boolean } => x !== null);

    if (numericAmounts.length === 0) continue;

    // Prefer the last decimal monetary amount, else the last positive numeric amount
    const decimalCandidates = numericAmounts.filter((a) => a.hasDecimal);
    const chosen =
      decimalCandidates[decimalCandidates.length - 1] ?? numericAmounts[numericAmounts.length - 1]!;

    const planDesc = withoutNum
      .replace(new RegExp(`(?:₹|INR|Rs\\.?)?\\s*${chosen.raw.replace(".", "\\.")}$`), "")
      .replace(/\s+/g, " ")
      .trim();

    rows.push([rawNum, planDesc || "Mobile service", chosen.val.toFixed(2)]);
  }

  if (rows.length === 0) {
    return {
      headers: ["Raw Line"],
      rows: lines.slice(0, 10).map((l) => [l]),
    };
  }

  return {
    headers: ["Mobile Number", "Plan Description", "Billed Amount"],
    rows,
  };
}

/** Auto-detects number, amount, plan, and tax columns from headers and sample data rows. */
export function detectColumns(
  headers: string[],
  rows: string[][],
  savedMapping?: ColumnSelection | null,
): BillPreviewPayload {
  const sampleRows = rows.slice(0, 10);

  if (
    savedMapping &&
    headers.includes(savedMapping.numberColumn) &&
    headers.includes(savedMapping.amountColumn)
  ) {
    return {
      headers,
      rows: sampleRows,
      suggested: {
        numberColumn: savedMapping.numberColumn,
        amountColumn: savedMapping.amountColumn,
        planColumn:
          savedMapping.planColumn && headers.includes(savedMapping.planColumn)
            ? savedMapping.planColumn
            : null,
        taxColumn:
          savedMapping.taxColumn && headers.includes(savedMapping.taxColumn)
            ? savedMapping.taxColumn
            : null,
      },
      confident: true,
    };
  }

  const numberCandidates: Array<{ header: string; score: number }> = [];
  const amountCandidates: Array<{ header: string; score: number }> = [];
  let planColumn: string | null = null;
  let taxColumn: string | null = null;

  headers.forEach((header, idx) => {
    const h = header.toLowerCase();
    const values = sampleRows.map((r) => r[idx] ?? "").filter((v) => v.length > 0);
    const phoneRatio =
      values.length > 0 ? values.filter((v) => looksLikePhoneOrIccid(v)).length / values.length : 0;
    const amountRatio =
      values.length > 0
        ? values.filter((v) => parseAmountValue(v) !== null && !looksLikePhoneOrIccid(v)).length /
          values.length
        : 0;

    if (/^(mobile|phone|msisdn|sim|service|contact).*(num|no|id)?$|iccid|^number$/i.test(h)) {
      numberCandidates.push({ header, score: 10 + phoneRatio * 10 });
    } else if (/num|no\b|msisdn|mobile|phone|iccid/i.test(h) && phoneRatio >= 0.5) {
      numberCandidates.push({ header, score: 6 + phoneRatio * 10 });
    }

    if (
      /amount\s*incl|billed\s*amount|total\s*amount|net\s*payable|final\s*amount|^billed$|^amount$|^charges?$/i.test(
        h,
      ) &&
      amountRatio >= 0.5
    ) {
      amountCandidates.push({ header, score: 10 + amountRatio * 10 });
    } else if (
      /amount|charge|total|subtotal|fee|payable/i.test(h) &&
      !/tax|gst|cgst|sgst|%|line/i.test(h) &&
      amountRatio >= 0.5
    ) {
      amountCandidates.push({ header, score: 5 + amountRatio * 10 });
    }

    if (!planColumn && /plan|tariff|pack|description/i.test(h)) {
      planColumn = header;
    }
    if (!taxColumn && /\btax\b|\bgst\b|cgst|sgst/i.test(h)) {
      taxColumn = header;
    }
  });

  numberCandidates.sort((a, b) => b.score - a.score);
  amountCandidates.sort((a, b) => b.score - a.score);

  const numberColumn = numberCandidates[0]?.header ?? null;
  const amountColumn = amountCandidates[0]?.header ?? null;

  // Ambiguous if multiple competing amount columns are similarly scored without an obvious winner,
  // or if either column lacks high confidence
  const ambiguousAmount =
    amountCandidates.length > 1 &&
    amountCandidates[0]!.score < 16 &&
    amountCandidates[0]!.score - amountCandidates[1]!.score <= 2;

  const hasHighConfNumber = (numberCandidates[0]?.score ?? 0) >= 12;
  const hasHighConfAmount = (amountCandidates[0]?.score ?? 0) >= 12 && !ambiguousAmount;
  const confident = Boolean(numberColumn && amountColumn && hasHighConfNumber && hasHighConfAmount);

  return {
    headers,
    rows: sampleRows,
    suggested: {
      numberColumn,
      amountColumn,
      planColumn,
      taxColumn,
    },
    confident,
    ...(confident
      ? {}
      : {
          reason:
            "Unable to confidently auto-detect number and amount columns. Please confirm the column mapping.",
        }),
  };
}

/** Maps raw table rows into structured ParsedBillRow records using the selected columns. */
export function applyColumnMapping(
  headers: string[],
  rows: string[][],
  selection: ColumnSelection,
): ParsedBillRow[] {
  const numIdx = headers.indexOf(selection.numberColumn);
  const amtIdx = headers.indexOf(selection.amountColumn);
  const planIdx = selection.planColumn ? headers.indexOf(selection.planColumn) : -1;
  const taxIdx = selection.taxColumn ? headers.indexOf(selection.taxColumn) : -1;

  if (numIdx === -1 || amtIdx === -1) {
    throw new Error("Selected numberColumn or amountColumn was not found in file headers.");
  }

  const parsed: ParsedBillRow[] = [];
  rows.forEach((row) => {
    const rawNumber = (row[numIdx] ?? "").trim();
    const amount = parseAmountValue(row[amtIdx]);
    if (!rawNumber || amount === null) {
      return;
    }
    if (!looksLikePhoneOrIccid(rawNumber)) {
      return;
    }
    parsed.push({
      lineNumber: parsed.length + 1,
      rawNumber,
      normalizedNumber: normalizeLast10Digits(rawNumber),
      billedAmount: amount,
      planText: planIdx >= 0 ? (row[planIdx] ?? "").trim() || null : null,
      taxAmount: taxIdx >= 0 ? parseAmountValue(row[taxIdx]) : null,
    });
  });

  if (parsed.length === 0 && rows.length > 0) {
    rows.forEach((row) => {
      const rawNumber = (row[numIdx] ?? "").trim();
      const amount = parseAmountValue(row[amtIdx]);
      if (!rawNumber || amount === null) return;
      parsed.push({
        lineNumber: parsed.length + 1,
        rawNumber,
        normalizedNumber: normalizeLast10Digits(rawNumber),
        billedAmount: amount,
        planText: planIdx >= 0 ? (row[planIdx] ?? "").trim() || null : null,
        taxAmount: taxIdx >= 0 ? parseAmountValue(row[taxIdx]) : null,
      });
    });
  }

  return parsed;
}

/** Parses a bill file buffer into structured rows, NEEDS_MAPPING preview, or SCANNED status. */
export async function parseBillBuffer(options: {
  extension: SupportedBillExtension;
  buffer: Buffer;
  savedMapping?: ColumnSelection | null;
  enableOcr?: boolean;
  ocrExtract?: OcrExtractFn;
}): Promise<ParseBillResult> {
  const { extension, buffer, savedMapping, enableOcr = false, ocrExtract } = options;

  let headers: string[] = [];
  let rows: string[][] = [];
  let ocrUsed = false;

  if (extension === ".pdf") {
    const pdf = await extractPdfLines(buffer);
    if (pdf.passwordProtected) {
      return {
        kind: "FAILED",
        message: "This PDF is password-protected. Remove the password and upload again.",
      };
    }

    const totalTextLen = pdf.lines.join("").replace(/\s+/g, "").length;
    if (totalTextLen < 20) {
      if (enableOcr && ocrExtract) {
        const ocrText = await ocrExtract(buffer);
        const ocrLines = ocrText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (ocrLines.join("").replace(/\s+/g, "").length >= 20) {
          ocrUsed = true;
          const table = extractTableFromPdfLines(ocrLines);
          headers = table.headers;
          rows = table.rows;
        }
      }

      if (rows.length === 0) {
        return {
          kind: "SCANNED",
          message:
            "This PDF appears to be a scanned image with no selectable text layer. Upload the Excel or CSV version, or enable OCR.",
        };
      }
    } else {
      const table = extractTableFromPdfLines(pdf.lines);
      headers = table.headers;
      rows = table.rows;
      if (headers.length === 1 && headers[0] === "Raw Line") {
        return {
          kind: "NEEDS_MAPPING",
          preview: {
            headers,
            rows,
            suggested: {
              numberColumn: null,
              amountColumn: null,
              planColumn: null,
              taxColumn: null,
            },
            confident: false,
            reason: "Could not identify structured mobile number and amount rows in this PDF.",
          },
          message: "Column mapping or spreadsheet export is needed for this bill.",
        };
      }
    }
  } else {
    const table = extractSpreadsheetTable(buffer);
    headers = table.headers;
    rows = table.rows;
  }

  if (headers.length === 0 || rows.length === 0) {
    return {
      kind: "FAILED",
      message: "No readable data rows were found in the uploaded bill.",
    };
  }

  const preview = detectColumns(headers, rows, savedMapping);
  if (!preview.confident || !preview.suggested.numberColumn || !preview.suggested.amountColumn) {
    return {
      kind: "NEEDS_MAPPING",
      preview,
      message: preview.reason ?? "Please confirm the mobile number and billed amount columns.",
    };
  }

  const parsedRows = applyColumnMapping(headers, rows, {
    numberColumn: preview.suggested.numberColumn,
    amountColumn: preview.suggested.amountColumn,
    planColumn: preview.suggested.planColumn,
    taxColumn: preview.suggested.taxColumn,
  });

  if (parsedRows.length === 0) {
    return {
      kind: "NEEDS_MAPPING",
      preview: {
        ...preview,
        confident: false,
        reason: "No valid mobile numbers and amounts matched the detected columns.",
      },
      message: "Please confirm the number and amount columns.",
    };
  }

  const totalBilled =
    Math.round(parsedRows.reduce((acc, r) => acc + r.billedAmount, 0) * 100) / 100;

  return {
    kind: "PARSED",
    parsedRows,
    preview,
    totalBilled,
    ocrUsed,
  };
}
