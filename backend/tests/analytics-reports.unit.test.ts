import {
  AssetStatus,
  AssetType,
  BillLineCategory,
  BillStatus,
  SavingStatus,
  type PrismaClient,
} from "@prisma/client";
import ExcelJS from "exceljs";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { BILL_NO_USAGE_BANNER } from "../src/bills/constants.js";
import { extractPdfLines } from "../src/bills/parser.js";
import { parseEnv } from "../src/config/env.js";
import { hashPassword } from "../src/lib/crypto.js";

const GOLDEN_DIR = path.resolve(process.cwd(), "tests", "fixtures", "golden");

function createAnalyticsReportsStub(options?: { billMode?: "none" | "one" | "two" }) {
  const billMode = options?.billMode ?? "two";
  const operators = new Map<
    string,
    { id: string; email: string; name: string; passwordHash: string }
  >();
  const sessions = new Map<
    string,
    {
      id: string;
      tokenHash: string;
      csrfToken: string;
      operatorId: string;
      expiresAt: Date;
      revokedAt: Date | null;
    }
  >();

  const employees = [
    { id: "P1", employeeId: "HKBK-01", name: "Meera", department: "Degree", mobile: "9900814738" },
    { id: "P2", employeeId: "HKBK-02", name: "Rohit", department: "B.Tech", mobile: "7019254084" },
  ];

  const assets = [
    {
      id: "SIM-0419",
      type: AssetType.SIM,
      status: AssetStatus.ISSUED,
      number: "9900814738",
      iccid: "89911012000032000419",
      operator: "Airtel",
      plan: "Education 399",
      charge: 399,
      device: null,
      imei: null,
      serial: null,
      purchaseDate: null,
      registeredAt: new Date("2026-10-10T09:00:00.000Z"),
      department: "Degree",
      holderId: "P1",
      holder: employees[0]!,
      issuedAt: new Date("2026-10-12T09:00:00.000Z"),
      dueDate: new Date("2026-11-12T09:00:00.000Z"),
    },
    {
      id: "SIM-0398",
      type: AssetType.SIM,
      status: AssetStatus.ISSUED,
      number: "7019254084",
      iccid: "89911012000032000398",
      operator: "Jio",
      plan: "Campus 299",
      charge: 299,
      device: null,
      imei: null,
      serial: null,
      purchaseDate: null,
      registeredAt: new Date("2026-11-05T09:00:00.000Z"),
      department: "B.Tech",
      holderId: "P2",
      holder: employees[1]!,
      issuedAt: new Date("2026-11-06T09:00:00.000Z"),
      dueDate: new Date("2026-12-20T09:00:00.000Z"),
    },
    {
      id: "SIM-0381",
      type: AssetType.SIM,
      status: AssetStatus.INACTIVE,
      number: "8073149552",
      iccid: "89911012000032000381",
      operator: "Vi",
      plan: "Paused",
      charge: 0,
      device: null,
      imei: null,
      serial: null,
      purchaseDate: null,
      registeredAt: new Date("2026-09-01T09:00:00.000Z"),
      department: "B.Tech",
      holderId: null,
      holder: null,
      issuedAt: null,
      dueDate: null,
    },
    {
      id: "MOB-0192",
      type: AssetType.MOBILE,
      status: AssetStatus.AVAILABLE,
      number: null,
      iccid: null,
      operator: null,
      plan: null,
      charge: 18999,
      device: "Motorola Edge 50",
      imei: "356938112232841",
      serial: "SN-M192",
      purchaseDate: "2026-10-01",
      registeredAt: new Date("2026-10-01T09:00:00.000Z"),
      department: "B.Tech",
      holderId: null,
      holder: null,
      issuedAt: null,
      dueDate: null,
    },
  ];

  const allBills = [
    {
      id: "BILL-OCT",
      month: "2026-10",
      fileName: "oct_2026.csv",
      status: BillStatus.COMPARED,
      totalBilled: 598,
      lines: [
        {
          id: "L-O1",
          billId: "BILL-OCT",
          lineNumber: 1,
          rawNumber: "9900814738",
          normalizedNumber: "9900814738",
          assetId: "SIM-0419",
          billedAmount: 399,
          expectedAmount: 399,
          category: BillLineCategory.MATCHED,
          reason: "Matched",
          asset: assets[0]!,
          bill: { month: "2026-10", fileName: "oct_2026.csv" },
        },
        {
          id: "L-O2",
          billId: "BILL-OCT",
          lineNumber: 2,
          rawNumber: "8073149552",
          normalizedNumber: "8073149552",
          assetId: "SIM-0381",
          billedAmount: 199,
          expectedAmount: 0,
          category: BillLineCategory.EXCEPTION,
          reason: "Billed while idle",
          asset: assets[2]!,
          bill: { month: "2026-10", fileName: "oct_2026.csv" },
        },
      ],
    },
    {
      id: "BILL-NOV",
      month: "2026-11",
      fileName: "nov_2026.csv",
      status: BillStatus.COMPARED,
      totalBilled: 897,
      lines: [
        {
          id: "L-N1",
          billId: "BILL-NOV",
          lineNumber: 1,
          rawNumber: "9900814738",
          normalizedNumber: "9900814738",
          assetId: "SIM-0419",
          billedAmount: 399,
          expectedAmount: 399,
          category: BillLineCategory.MATCHED,
          reason: "Matched",
          asset: assets[0]!,
          bill: { month: "2026-11", fileName: "nov_2026.csv" },
        },
        {
          id: "L-N2",
          billId: "BILL-NOV",
          lineNumber: 2,
          rawNumber: "7019254084",
          normalizedNumber: "7019254084",
          assetId: "SIM-0398",
          billedAmount: 299,
          expectedAmount: 299,
          category: BillLineCategory.MATCHED,
          reason: "Matched",
          asset: assets[1]!,
          bill: { month: "2026-11", fileName: "nov_2026.csv" },
        },
        {
          id: "L-N3",
          billId: "BILL-NOV",
          lineNumber: 3,
          rawNumber: "8073149552",
          normalizedNumber: "8073149552",
          assetId: "SIM-0381",
          billedAmount: 199,
          expectedAmount: 0,
          category: BillLineCategory.EXCEPTION,
          reason: "Billed while idle",
          asset: assets[2]!,
          bill: { month: "2026-11", fileName: "nov_2026.csv" },
        },
      ],
    },
  ];

  const bills = billMode === "none" ? [] : billMode === "one" ? [allBills[1]!] : allBills;
  const billLines = bills.flatMap((b) => b.lines);

  const assignments = [
    {
      id: "A1",
      assetId: "SIM-0419",
      employeeId: "P1",
      returnedAt: new Date("2026-10-25T10:00:00.000Z"),
      asset: assets[0]!,
      employee: employees[0]!,
    },
    {
      id: "A2",
      assetId: "SIM-0398",
      employeeId: "P2",
      returnedAt: new Date("2026-11-18T10:00:00.000Z"),
      asset: assets[1]!,
      employee: employees[1]!,
    },
  ];

  const savings = [
    {
      id: "SAV-1",
      billId: "BILL-OCT",
      assetId: "SIM-0381",
      normalizedNumber: "8073149552",
      month: "2026-10",
      reason: "Billed while idle",
      monthlyAmount: 199,
      status: SavingStatus.PENDING,
      realisedMonth: null,
      asset: assets[2]!,
    },
  ];

  const activityLogs: Array<Record<string, unknown>> = [
    {
      id: "LOG-1",
      ts: new Date("2026-10-12T09:00:00.000Z"),
      action: "Asset issued",
      assetId: "SIM-0419",
      assetRef: "SIM-0419",
      details: "Issued to Meera",
      actor: "Admin",
      asset: assets[0]!,
    },
    {
      id: "LOG-2",
      ts: new Date("2026-11-06T09:00:00.000Z"),
      action: "Asset issued",
      assetId: "SIM-0398",
      assetRef: "SIM-0398",
      details: "Issued to Rohit",
      actor: "Admin",
      asset: assets[1]!,
    },
  ];

  const reportDownloads: Array<Record<string, unknown>> = [];
  let seq = 1;

  const stub = {
    operator: {
      findUnique: async ({ where }: { where: { email?: string; id?: string } }) => {
        for (const op of operators.values()) {
          if (where.email && op.email === where.email) return op;
          if (where.id && op.id === where.id) return op;
        }
        return null;
      },
      create: async ({ data }: { data: { email: string; name: string; passwordHash: string } }) => {
        const op = { id: `OP-${seq++}`, ...data };
        operators.set(op.id, op);
        return op;
      },
    },
    operatorSession: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const s = { id: `SESS-${seq++}`, revokedAt: null, ...data } as never;
        sessions.set((s as { tokenHash: string }).tokenHash, s);
        return s;
      },
      findUnique: async ({ where }: { where: { tokenHash: string } }) => {
        const s = sessions.get(where.tokenHash);
        if (!s) return null;
        return { ...s, operator: operators.get(s.operatorId)! };
      },
    },
    bill: {
      findMany: async ({ where }: { where?: { status?: BillStatus; month?: { in?: string[] } } }) =>
        bills.filter((b) => {
          if (where?.status && b.status !== where.status) return false;
          if (where?.month?.in && !where.month.in.includes(b.month)) return false;
          return true;
        }),
      count: async () => bills.length,
    },
    billLine: {
      findMany: async () => billLines,
    },
    asset: {
      findMany: async ({
        where,
      }: {
        where?: {
          type?: AssetType;
          holderId?: { not: null };
          AND?: Array<Record<string, unknown>>;
        };
      }) =>
        assets.filter((a) => {
          if (where?.type && a.type !== where.type) return false;
          if (where?.holderId?.not === null && !a.holderId) return false;
          return true;
        }),
    },
    assignment: {
      findMany: async () => assignments,
    },
    saving: {
      findMany: async () => savings,
    },
    activityLog: {
      findMany: async () => activityLogs,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const entry = {
          id: `LOG-${seq++}`,
          ts: new Date(),
          asset: null,
          ...data,
        };
        activityLogs.push(entry);
        return entry;
      },
    },
    reportDownload: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `REP-${seq++}`, createdAt: new Date(), ...data };
        reportDownloads.unshift(row);
        return row;
      },
      findMany: async () => reportDownloads,
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(stub),
  };

  return {
    prisma: stub as unknown as PrismaClient,
    state: { activityLogs, reportDownloads },
  };
}

async function loginStub(app: Awaited<ReturnType<typeof buildApp>>, prisma: PrismaClient) {
  const password = "AnalyticsPass!2026";
  const passwordHash = await hashPassword(password);
  await (
    prisma as unknown as { operator: { create: (x: unknown) => Promise<unknown> } }
  ).operator.create({
    data: {
      email: "analytics-op@hkbk.edu.in",
      name: "Analytics Operator",
      passwordHash,
    },
  });
  const login = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email: "analytics-op@hkbk.edu.in", password },
  });
  return {
    cookie: String(login.headers["set-cookie"]).split(";")[0]!,
    csrfToken: login.json().csrfToken as string,
  };
}

const env = parseEnv({
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://simdesk@localhost:5432/simdesk",
});

describe("Analytics honest states, series filters, and golden-file reports", () => {
  const apps: Array<{ close: () => Promise<void> }> = [];
  afterEach(async () => {
    while (apps.length > 0) {
      await apps.pop()?.close();
    }
  });

  it("returns null + No bill uploaded when 0 bills exist, and Needs more bills when < 2 bills exist", async () => {
    // Case A: 0 bills -> NO_BILL
    const noBillStub = createAnalyticsReportsStub({ billMode: "none" });
    const appNoBill = await buildApp({
      env,
      prisma: noBillStub.prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    apps.push(appNoBill);
    const auth0 = await loginStub(appNoBill, noBillStub.prisma);

    const sum0 = await appNoBill.inject({
      method: "GET",
      url: "/analytics/summary?period=last3Months&groupBy=month&compare=previous&now=2026-12-15T06:00:00.000Z",
      headers: { cookie: auth0.cookie },
    });
    expect(sum0.statusCode).toBe(200);
    expect(sum0.json().state).toBe("NO_BILL");
    expect(sum0.json().statusMessage).toBe("No bill uploaded");
    expect(sum0.json().metrics.monthlySpend.value).toBeNull();
    expect(sum0.json().metrics.idleButBilledAmount.value).toBeNull();
    expect(sum0.json().metrics.idleButBilledAmount.reviewOnly).toBe(true);

    const series0 = await appNoBill.inject({
      method: "GET",
      url: "/analytics/series?chart=spend&period=last3Months&groupBy=month&now=2026-12-15T06:00:00.000Z",
      headers: { cookie: auth0.cookie },
    });
    expect(series0.statusCode).toBe(200);
    expect(series0.json().state).toBe("NO_BILL");
    expect(
      series0
        .json()
        .points.every(
          (p: { value: unknown; statusMessage: string }) =>
            p.value === null && p.statusMessage === "No bill uploaded",
        ),
    ).toBe(true);

    // Case B: 1 bill only -> NEEDS_MORE_BILLS
    const oneBillStub = createAnalyticsReportsStub({ billMode: "one" });
    const appOneBill = await buildApp({
      env,
      prisma: oneBillStub.prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    apps.push(appOneBill);
    const auth1 = await loginStub(appOneBill, oneBillStub.prisma);

    const sum1 = await appOneBill.inject({
      method: "GET",
      url: "/analytics/summary?period=last3Months&compare=previous&now=2026-12-15T06:00:00.000Z",
      headers: { cookie: auth1.cookie },
    });
    expect(sum1.statusCode).toBe(200);
    expect(sum1.json().state).toBe("NEEDS_MORE_BILLS");
    expect(sum1.json().statusMessage).toBe("Needs more bills");
    expect(sum1.json().metrics.monthlySpend.value).toBe(897);
    expect(sum1.json().metrics.monthlySpend.changeLabel).toBe("Needs more bills");
  });

  it("returns summary calculations, series takeaways, no-bill months, and GET /assets-compatible filters across all 4 charts", async () => {
    const { prisma } = createAnalyticsReportsStub({ billMode: "two" });
    const app = await buildApp({
      env,
      prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    apps.push(app);
    const { cookie } = await loginStub(app, prisma);

    // Compare Nov (thisMonth=2026-11) vs Oct (last month=2026-10)
    const sumRes = await app.inject({
      method: "GET",
      url: "/analytics/summary?period=custom&from=2026-11&to=2026-11&groupBy=department&compare=previous",
      headers: { cookie },
    });
    expect(sumRes.statusCode).toBe(200);
    expect(sumRes.json().metrics.monthlySpend.value).toBe(897);
    expect(sumRes.json().metrics.monthlySpend.change).toBe(299);
    expect(sumRes.json().metrics.monthlySpend.howCalculated).toBeTruthy();
    expect(sumRes.json().metrics.costPerIssuedSim.value).toBe(448.5);
    expect(sumRes.json().metrics.idleButBilledAmount.value).toBe(199);
    expect(sumRes.json().metrics.idleButBilledAmount.reviewOnly).toBe(true);
    expect(sumRes.json().metrics.allocation.percentIssued).toBe(50);
    expect(sumRes.json().metrics.allocation.percentAvailable).toBe(25);
    expect(sumRes.json().metrics.allocation.howCalculated).toBeTruthy();

    // Month-wise spend across Oct, Nov, Dec (Dec has no bill -> null + "No bill uploaded")
    const spendMonth = await app.inject({
      method: "GET",
      url: "/analytics/series?chart=spend&period=last3Months&groupBy=month&now=2026-12-15T06:00:00.000Z",
      headers: { cookie },
    });
    expect(spendMonth.statusCode).toBe(200);
    const points = spendMonth.json().points as Array<{
      key: string;
      value: number | null;
      noBill: boolean;
      statusMessage: string | null;
      filter: Record<string, string>;
    }>;
    expect(points.map((p) => p.key)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(points[0]?.value).toBe(598);
    expect(points[1]?.value).toBe(897);
    expect(points[2]?.value).toBeNull();
    expect(points[2]?.noBill).toBe(true);
    expect(points[2]?.statusMessage).toBe("No bill uploaded");
    expect(spendMonth.json().takeaway).toContain("2026-11");

    // Verify all 4 charts return filters on every datapoint
    for (const chart of ["spend", "idleBilled", "allocation", "returns"] as const) {
      const deptSeries = await app.inject({
        method: "GET",
        url: `/analytics/series?chart=${chart}&period=custom&from=2026-10&to=2026-11&groupBy=department`,
        headers: { cookie },
      });
      expect(deptSeries.statusCode).toBe(200);
      expect(typeof deptSeries.json().takeaway).toBe("string");
      for (const pt of deptSeries.json().points as Array<{ filter: Record<string, string> }>) {
        expect(pt.filter).toBeTypeOf("object");
      }
    }
  });

  it("matches golden CSV output, month-wise & department-wise ExcelJS/PDF sections with totals, and logs every download", async () => {
    const { prisma, state } = createAnalyticsReportsStub({ billMode: "two" });
    const app = await buildApp({
      env,
      prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    apps.push(app);
    const { cookie, csrfToken } = await loginStub(app, prisma);

    // 1. Golden CSV export for filtered SIM inventory (excludes INACTIVE/unassigned or matches Dept Degree & B.Tech Issued)
    const goldenCsvExpected = readFileSync(
      path.join(GOLDEN_DIR, "sim_inventory_none.csv"),
      "utf8",
    ).replace(/\r\n/g, "\n");

    const csvRes = await app.inject({
      method: "POST",
      url: "/reports",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: {
        report: "sim_inventory",
        groupBy: "none",
        range: { from: "2026-10", to: "2026-11" },
        departments: ["Degree", "B.Tech"],
        format: "csv",
      },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.body.replace(/\r\n/g, "\n")).toBe(goldenCsvExpected);
    expect(csvRes.headers["content-type"]).toContain("text/csv");

    // 2. Month-wise ExcelJS (.xlsx) golden structure check (filtered to 2026-10..2026-11, department_expense)
    const xlsxMonthRes = await app.inject({
      method: "POST",
      url: "/reports",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: {
        report: "department_expense",
        groupBy: "month",
        range: { from: "2026-10", to: "2026-11" },
        format: "xlsx",
      },
    });
    expect(xlsxMonthRes.statusCode).toBe(200);
    expect(xlsxMonthRes.headers["content-type"]).toContain("spreadsheetml.sheet");

    const wbMonth = new ExcelJS.Workbook();
    await wbMonth.xlsx.load(xlsxMonthRes.rawPayload as unknown as ArrayBuffer);
    const wsMonth = wbMonth.getWorksheet("Report")!;
    const monthSheetLines: string[] = [];
    wsMonth.eachRow((row) => {
      const vals = (row.values as unknown[]).slice(1).map((v) => String(v ?? ""));
      monthSheetLines.push(vals.join(" | "));
    });
    const monthText = monthSheetLines.join("\n");
    expect(monthText).toContain("Month: 2026-10");
    expect(monthText).toContain("Section Total (Month: 2026-10) | 2 rows | Total: ₹598.00");
    expect(monthText).toContain("Month: 2026-11");
    expect(monthText).toContain("Section Total (Month: 2026-11) | 3 rows | Total: ₹897.00");

    // 3. Department-wise PDF golden structure check (filtered ONLY to B.Tech!)
    const pdfDeptRes = await app.inject({
      method: "POST",
      url: "/reports",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: {
        report: "department_expense",
        groupBy: "department",
        departments: ["B.Tech"],
        format: "pdf",
      },
    });
    expect(pdfDeptRes.statusCode).toBe(200);
    expect(pdfDeptRes.headers["content-type"]).toBe("application/pdf");

    const extracted = await extractPdfLines(pdfDeptRes.rawPayload);
    const pdfText = extracted.lines.join("\n");
    expect(pdfText).toContain("Department: B.Tech");
    expect(pdfText).toContain("Section Total (Department: B.Tech): 3 rows");
    // Filtered export must NOT include Degree rows!
    expect(pdfText).not.toContain("Department: Degree");
    expect(pdfText).not.toContain("99008");
    expect(pdfText).toContain(BILL_NO_USAGE_BANNER);

    // 4. All remaining report keys generate cleanly
    for (const reportKey of [
      "mobile_inventory",
      "active_inactive_sims",
      "employee_allocation",
      "monthly_bill_comparison",
      "potential_cost_saving",
      "activity_log",
    ]) {
      const r = await app.inject({
        method: "POST",
        url: "/reports",
        headers: { cookie, "x-csrf-token": csrfToken },
        payload: { report: reportKey, groupBy: "none", format: "csv" },
      });
      expect(r.statusCode).toBe(200);
      // CSV always includes Month and Department columns
      const headerLine = r.body.split("\n")[0];
      expect(headerLine).toContain("Month");
      expect(headerLine).toContain("Department");
    }

    // 5. Recent downloads & ActivityLog "Report generated" entries
    const recentRes = await app.inject({
      method: "GET",
      url: "/reports/recent",
      headers: { cookie },
    });
    expect(recentRes.statusCode).toBe(200);
    expect(recentRes.json().downloads.length).toBe(9);
    expect(state.activityLogs.filter((l) => l.action === "Report generated").length).toBe(9);
  });
});
