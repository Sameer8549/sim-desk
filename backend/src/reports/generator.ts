import { AssetType, type PrismaClient } from "@prisma/client";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { z } from "zod";
import { BILL_NO_USAGE_BANNER } from "../bills/constants.js";
import { formatStatusLabel } from "../lib/asset-validation.js";
import { maskIccid, maskImei, maskNumber } from "../lib/masking.js";

export const REPORT_DEFS = {
  sim_inventory: { label: "Complete SIM inventory", hasMonetaryTotal: true },
  mobile_inventory: { label: "Mobile device inventory", hasMonetaryTotal: true },
  active_inactive_sims: { label: "Active and inactive SIMs", hasMonetaryTotal: true },
  employee_allocation: { label: "Employee allocation", hasMonetaryTotal: false },
  department_expense: { label: "Department-wise expense", hasMonetaryTotal: true },
  monthly_bill_comparison: { label: "Monthly bill comparison", hasMonetaryTotal: true },
  potential_cost_saving: { label: "Potential cost-saving", hasMonetaryTotal: true },
  activity_log: { label: "Activity log", hasMonetaryTotal: false },
} as const;

export type ReportKey = keyof typeof REPORT_DEFS;

const REPORT_ALIASES: Record<string, ReportKey> = {
  sim_inventory: "sim_inventory",
  "complete sim inventory": "sim_inventory",
  "sim inventory": "sim_inventory",
  mobile_inventory: "mobile_inventory",
  "mobile device inventory": "mobile_inventory",
  "mobile inventory": "mobile_inventory",
  active_inactive_sims: "active_inactive_sims",
  "active and inactive sims": "active_inactive_sims",
  employee_allocation: "employee_allocation",
  "employee allocation": "employee_allocation",
  department_expense: "department_expense",
  "department-wise expense": "department_expense",
  "department wise expense": "department_expense",
  monthly_bill_comparison: "monthly_bill_comparison",
  "monthly bill comparison": "monthly_bill_comparison",
  potential_cost_saving: "potential_cost_saving",
  "potential cost-saving": "potential_cost_saving",
  "potential cost saving": "potential_cost_saving",
  activity_log: "activity_log",
  "activity log": "activity_log",
};

export function resolveReportKey(raw: string): ReportKey | null {
  const normalized = raw.trim().toLowerCase();
  return REPORT_ALIASES[normalized] ?? null;
}

export const generateReportBodySchema = z.object({
  report: z
    .string()
    .trim()
    .min(1)
    .transform((v, ctx) => {
      const resolved = resolveReportKey(v);
      if (!resolved) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Unknown report type: ${v}` });
        return z.NEVER;
      }
      return resolved;
    }),
  groupBy: z
    .enum(["none", "month", "department", "None", "Month", "Department"])
    .default("none")
    .transform((v) => v.toLowerCase() as "none" | "month" | "department"),
  range: z
    .object({
      from: z
        .string()
        .trim()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "range.from must be YYYY-MM")
        .optional(),
      to: z
        .string()
        .trim()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "range.to must be YYYY-MM")
        .optional(),
    })
    .optional(),
  departments: z.array(z.string().trim().min(1).max(80)).default([]),
  format: z
    .enum(["pdf", "xlsx", "csv", "PDF", "XLSX", "CSV"])
    .default("csv")
    .transform((v) => v.toLowerCase() as "pdf" | "xlsx" | "csv"),
  includeFullNumbers: z.boolean().default(false),
  confirmFullNumbers: z.boolean().default(false),
});

export type GenerateReportInput = z.infer<typeof generateReportBodySchema>;

export class ReportGenerationError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

interface ReportTable {
  columns: string[];
  rows: Array<{
    month: string;
    department: string;
    amount: number;
    cells: string[];
  }>;
}

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatAmount(amount: number): string {
  return amount.toFixed(2);
}

/** Collects and filters report rows according to report type, date range, departments, and masking preference. */
async function buildReportTable(
  prisma: PrismaClient,
  input: GenerateReportInput,
): Promise<ReportTable> {
  const reveal = input.includeFullNumbers && input.confirmFullNumbers;
  const fmtPhone = (v: string | null | undefined) =>
    !v ? "—" : reveal ? v : (maskNumber(v) ?? "••••");
  const fmtImei = (v: string | null | undefined) =>
    !v ? "—" : reveal ? v : (maskImei(v) ?? "••••");
  const fmtIccid = (v: string | null | undefined) =>
    !v ? "—" : reveal ? v : (maskIccid(v) ?? "••••");

  let columns: string[] = [];
  let rawRows: ReportTable["rows"] = [];

  switch (input.report) {
    case "sim_inventory":
    case "active_inactive_sims": {
      const assets = await prisma.asset.findMany({
        where: { type: AssetType.SIM },
        include: { holder: { select: { name: true, department: true } } },
        orderBy: { id: "asc" },
      });
      columns = [
        "Month",
        "Department",
        "Inventory ID",
        "Number",
        "ICCID",
        "Operator",
        "Plan",
        "Monthly Charge",
        "Status",
        "Holder",
      ];
      rawRows = assets.map((a) => {
        const month = a.registeredAt.toISOString().slice(0, 7);
        const dept = a.department ?? a.holder?.department ?? "Unassigned";
        const amt = a.charge !== null && a.charge !== undefined ? Number(a.charge) : 0;
        return {
          month,
          department: dept,
          amount: amt,
          cells: [
            month,
            dept,
            a.id,
            fmtPhone(a.number),
            fmtIccid(a.iccid),
            a.operator ?? "—",
            a.plan ?? "—",
            formatAmount(amt),
            formatStatusLabel(a.status),
            a.holder?.name ?? "—",
          ],
        };
      });
      break;
    }

    case "mobile_inventory": {
      const assets = await prisma.asset.findMany({
        where: { type: AssetType.MOBILE },
        include: { holder: { select: { name: true, department: true } } },
        orderBy: { id: "asc" },
      });
      columns = [
        "Month",
        "Department",
        "Inventory ID",
        "Device",
        "IMEI",
        "Serial",
        "Purchase Value",
        "Status",
        "Holder",
      ];
      rawRows = assets.map((a) => {
        const month = a.purchaseDate?.slice(0, 7) || a.registeredAt.toISOString().slice(0, 7);
        const dept = a.department ?? a.holder?.department ?? "Unassigned";
        const amt = a.charge !== null && a.charge !== undefined ? Number(a.charge) : 0;
        return {
          month,
          department: dept,
          amount: amt,
          cells: [
            month,
            dept,
            a.id,
            a.device ?? "—",
            fmtImei(a.imei),
            a.serial ?? "—",
            formatAmount(amt),
            formatStatusLabel(a.status),
            a.holder?.name ?? "—",
          ],
        };
      });
      break;
    }

    case "employee_allocation": {
      const assets = await prisma.asset.findMany({
        where: { holderId: { not: null } },
        include: {
          holder: { select: { employeeId: true, name: true, department: true, mobile: true } },
        },
        orderBy: [{ department: "asc" }, { id: "asc" }],
      });
      columns = [
        "Month",
        "Department",
        "Employee ID",
        "Employee Name",
        "Mobile",
        "Asset ID",
        "Asset Type",
        "Asset Status",
        "Due Date",
      ];
      rawRows = assets
        .filter((a) => a.holder !== null)
        .map((a) => {
          const month = (a.issuedAt ?? a.registeredAt).toISOString().slice(0, 7);
          const dept = a.holder!.department ?? a.department ?? "Unassigned";
          return {
            month,
            department: dept,
            amount: 0,
            cells: [
              month,
              dept,
              a.holder!.employeeId,
              a.holder!.name,
              fmtPhone(a.holder!.mobile),
              a.id,
              a.type,
              formatStatusLabel(a.status),
              a.dueDate ? a.dueDate.toISOString().slice(0, 10) : "—",
            ],
          };
        });
      break;
    }

    case "department_expense":
    case "monthly_bill_comparison": {
      const lines = await prisma.billLine.findMany({
        include: {
          bill: { select: { month: true, fileName: true } },
          asset: { select: { id: true, department: true, operator: true } },
        },
        orderBy: [{ bill: { month: "asc" } }, { lineNumber: "asc" }],
      });
      columns = [
        "Month",
        "Department",
        "Bill File",
        "Asset ID",
        "Number",
        "Billed Amount",
        "Expected Amount",
        "Difference",
        "Category",
        "Reason",
      ];
      rawRows = lines.map((l) => {
        const month = l.bill.month;
        const dept = l.asset?.department ?? "Unassigned";
        const billed = Number(l.billedAmount);
        const expected = Number(l.expectedAmount);
        const diff = Math.round((billed - expected) * 100) / 100;
        return {
          month,
          department: dept,
          amount: billed,
          cells: [
            month,
            dept,
            l.bill.fileName,
            l.assetId ?? "—",
            fmtPhone(l.normalizedNumber ?? l.rawNumber),
            formatAmount(billed),
            formatAmount(expected),
            formatAmount(diff),
            l.category,
            l.reason ?? "—",
          ],
        };
      });
      break;
    }

    case "potential_cost_saving": {
      const savings = await prisma.saving.findMany({
        include: {
          asset: { select: { department: true } },
        },
        orderBy: [{ month: "asc" }, { createdAt: "asc" }],
      });
      columns = [
        "Month",
        "Department",
        "Asset ID",
        "Number",
        "Reason",
        "Monthly Saving",
        "Status",
        "Realised Month",
      ];
      rawRows = savings.map((s) => {
        const dept = s.asset?.department ?? "Unassigned";
        const amt = Number(s.monthlyAmount);
        return {
          month: s.month,
          department: dept,
          amount: amt,
          cells: [
            s.month,
            dept,
            s.assetId ?? "—",
            fmtPhone(s.normalizedNumber),
            s.reason,
            formatAmount(amt),
            s.status,
            s.realisedMonth ?? "—",
          ],
        };
      });
      break;
    }

    case "activity_log": {
      const logs = await prisma.activityLog.findMany({
        include: {
          asset: { select: { department: true } },
        },
        orderBy: { ts: "desc" },
        take: 1000,
      });
      columns = ["Month", "Department", "Timestamp", "Action", "Asset", "Details", "Actor"];
      rawRows = logs.map((l) => {
        const month = l.ts.toISOString().slice(0, 7);
        const dept = l.asset?.department ?? "System";
        return {
          month,
          department: dept,
          amount: 0,
          cells: [month, dept, l.ts.toISOString(), l.action, l.assetRef, l.details, l.actor],
        };
      });
      break;
    }
  }

  // Apply month range and department filters so filtered exports contain ONLY matching rows
  const deptSet = new Set(input.departments.map((d) => d.trim().toLowerCase()));
  const filteredRows = rawRows.filter((row) => {
    if (input.range?.from && row.month < input.range.from) return false;
    if (input.range?.to && row.month > input.range.to) return false;
    if (deptSet.size > 0 && !deptSet.has(row.department.toLowerCase())) return false;
    return true;
  });

  return { columns, rows: filteredRows };
}

function groupReportRows(
  rows: ReportTable["rows"],
  groupBy: "none" | "month" | "department",
): Array<{ sectionTitle: string; rows: ReportTable["rows"]; totalAmount: number }> {
  if (groupBy === "none") {
    const total = Math.round(rows.reduce((s, r) => s + r.amount, 0) * 100) / 100;
    return [{ sectionTitle: "All records", rows, totalAmount: total }];
  }

  const map = new Map<string, ReportTable["rows"]>();
  for (const row of rows) {
    const key = groupBy === "month" ? row.month : row.department;
    const arr = map.get(key) ?? [];
    arr.push(row);
    map.set(key, arr);
  }

  const keys = Array.from(map.keys()).sort();
  return keys.map((k) => {
    const sectionRows = map.get(k)!;
    const total = Math.round(sectionRows.reduce((s, r) => s + r.amount, 0) * 100) / 100;
    const prefix = groupBy === "month" ? `Month: ${k}` : `Department: ${k}`;
    return {
      sectionTitle: prefix,
      rows: sectionRows,
      totalAmount: total,
    };
  });
}

function renderCsvBuffer(table: ReportTable): Buffer {
  const lines = [table.columns.map(escapeCsvCell).join(",")];
  for (const row of table.rows) {
    lines.push(row.cells.map(escapeCsvCell).join(","));
  }
  return Buffer.from(lines.join("\n") + "\n", "utf8");
}

async function renderXlsxBuffer(
  reportLabel: string,
  groupBy: "none" | "month" | "department",
  hasMonetaryTotal: boolean,
  table: ReportTable,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "HKBK SIM Desk";
  wb.created = new Date(0);
  const ws = wb.addWorksheet("Report");

  ws.addRow([`HKBK Group of Institutions · SIM Desk · ${reportLabel}`]);
  ws.addRow([`Grouping: ${groupBy} | ${BILL_NO_USAGE_BANNER}`]);
  ws.addRow([]);

  const sections = groupReportRows(table.rows, groupBy);
  if (sections.length === 0) {
    ws.addRow(["No matching records for the selected filters."]);
  } else {
    for (const section of sections) {
      if (groupBy !== "none") {
        ws.addRow([section.sectionTitle]);
      }
      const headerRow = ws.addRow(table.columns);
      headerRow.font = { bold: true };
      for (const row of section.rows) {
        ws.addRow(row.cells);
      }
      const totalLabel =
        groupBy === "none" ? "Grand Total" : `Section Total (${section.sectionTitle})`;
      const totalRow = ws.addRow([
        totalLabel,
        `${section.rows.length} rows`,
        ...(hasMonetaryTotal ? [`Total: ₹${formatAmount(section.totalAmount)}`] : []),
      ]);
      totalRow.font = { bold: true };
      ws.addRow([]);
    }
  }

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out);
}

async function renderPdfBuffer(
  reportLabel: string,
  groupBy: "none" | "month" | "department",
  hasMonetaryTotal: boolean,
  table: ReportTable,
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      margin: 36,
      size: "A4",
      info: {
        Title: reportLabel,
        Author: "HKBK SIM Desk",
        CreationDate: new Date(0),
      },
    });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(14).text(`HKBK SIM Desk — ${reportLabel}`);
    doc.fontSize(9).text(`Grouping: ${groupBy} | Total records: ${table.rows.length}`);
    doc.fontSize(8).text(BILL_NO_USAGE_BANNER);
    doc.moveDown(0.75);

    const sections = groupReportRows(table.rows, groupBy);
    if (sections.length === 0) {
      doc.fontSize(10).text("No matching records for the selected filters.");
    } else {
      for (const section of sections) {
        if (groupBy !== "none") {
          doc.fontSize(11).text(section.sectionTitle, { underline: true });
          doc.moveDown(0.2);
        }
        doc.fontSize(8).text(table.columns.join(" | "));
        for (const row of section.rows) {
          doc.fontSize(8).text(row.cells.join(" | "));
        }
        const summaryLine =
          groupBy === "none"
            ? `Grand Total: ${section.rows.length} rows${hasMonetaryTotal ? ` | ₹${formatAmount(section.totalAmount)}` : ""}`
            : `Section Total (${section.sectionTitle}): ${section.rows.length} rows${hasMonetaryTotal ? ` | ₹${formatAmount(section.totalAmount)}` : ""}`;
        doc.fontSize(9).text(summaryLine);
        doc.moveDown(0.6);
      }
    }

    doc.end();
  });
}

/** Generates a formatted report buffer (csv/xlsx/pdf), records ReportDownload, and writes ActivityLog entries. */
export async function generateReportDownload(
  prisma: PrismaClient,
  input: GenerateReportInput,
  actorName: string,
) {
  if (input.includeFullNumbers && !input.confirmFullNumbers) {
    throw new ReportGenerationError(
      400,
      "Exporting full unmasked numbers requires explicit confirmation (confirmFullNumbers: true).",
    );
  }

  const def = REPORT_DEFS[input.report];
  const table = await buildReportTable(prisma, input);

  let buffer: Buffer;
  let contentType: string;
  if (input.format === "csv") {
    buffer = renderCsvBuffer(table);
    contentType = "text/csv; charset=utf-8";
  } else if (input.format === "xlsx") {
    buffer = await renderXlsxBuffer(def.label, input.groupBy, def.hasMonetaryTotal, table);
    contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  } else {
    buffer = await renderPdfBuffer(def.label, input.groupBy, def.hasMonetaryTotal, table);
    contentType = "application/pdf";
  }

  const rangeSuffix =
    input.range?.from || input.range?.to
      ? `_${input.range.from ?? "start"}_to_${input.range.to ?? "end"}`
      : "";
  const fileName = `${input.report}_${input.groupBy}${rangeSuffix}.${input.format}`;

  const downloadRecord = await prisma.$transaction(async (tx) => {
    const rec = await tx.reportDownload.create({
      data: {
        fileName,
        report: def.label,
        groupBy: input.groupBy,
        format: input.format.toUpperCase(),
        rangeFrom: input.range?.from ?? null,
        rangeTo: input.range?.to ?? null,
        departments: input.departments,
        rowCount: table.rows.length,
        includeFullNumbers: input.includeFullNumbers && input.confirmFullNumbers,
        generatedBy: actorName,
      },
    });

    await tx.activityLog.create({
      data: {
        action: "Report generated",
        assetRef: "—",
        details: `Generated ${def.label} (${input.format.toUpperCase()}, groupBy=${input.groupBy}, ${table.rows.length} rows)`,
        actor: actorName,
      },
    });

    if (input.includeFullNumbers && input.confirmFullNumbers) {
      await tx.activityLog.create({
        data: {
          action: "Number revealed",
          assetRef: "—",
          details: `Exported full numbers in ${def.label} (${table.rows.length} rows) by ${actorName}`,
          actor: actorName,
        },
      });
    }

    return rec;
  });

  return {
    record: downloadRecord,
    fileName,
    contentType,
    buffer,
    rowCount: table.rows.length,
  };
}
