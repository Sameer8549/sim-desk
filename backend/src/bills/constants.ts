export const BILL_NO_USAGE_BANNER = "No usage data does not mean a SIM is inactive.";

export const MAX_BILL_FILE_BYTES = 20 * 1024 * 1024; // 20 MB

export const SUPPORTED_BILL_EXTENSIONS = [".pdf", ".xlsx", ".xls", ".csv", ".ods"] as const;

export type SupportedBillExtension = (typeof SUPPORTED_BILL_EXTENSIONS)[number];

export interface ParsedBillRow {
  lineNumber: number;
  rawNumber: string;
  normalizedNumber: string | null;
  billedAmount: number;
  planText?: string | null;
  taxAmount?: number | null;
}

export interface BillPreviewPayload {
  headers: string[];
  rows: string[][];
  suggested: {
    numberColumn: string | null;
    amountColumn: string | null;
    planColumn: string | null;
    taxColumn: string | null;
  };
  confident: boolean;
  reason?: string;
}

/** Normalizes any phone number/MSISDN to its last 10 digits, or returns null when shorter. */
export function normalizeLast10Digits(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 10) return null;
  // Preserve 19-20 digit ICCIDs separately from 10-digit mobile numbers; last-10 handles +91/0 prefixes
  if (digits.length >= 19 && digits.length <= 20 && digits.startsWith("89")) {
    return null;
  }
  return digits.slice(-10);
}

/** Extracts an ICCID string if the value looks like a 19-20 digit SIM ICCID. */
export function extractIccid(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length >= 19 && digits.length <= 20) {
    return digits;
  }
  return null;
}
