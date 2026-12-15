import {
  AssetStatus,
  AssetType,
  BillLineCategory,
  BillStatus,
  SavingStatus,
  type PrismaClient,
} from "@prisma/client";
import { readFileSync } from "node:fs";
import { rmSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { BILL_NO_USAGE_BANNER, normalizeLast10Digits } from "../src/bills/constants.js";
import { parseBillBuffer } from "../src/bills/parser.js";
import { compareBillWithInventory } from "../src/bills/service.js";
import { parseEnv } from "../src/config/env.js";
import { hashPassword } from "../src/lib/crypto.js";

const FIXTURES_DIR = path.resolve(process.cwd(), "tests", "fixtures");
const TEST_UPLOAD_DIR = path.resolve(process.cwd(), ".tmp-test-uploads-bills-unit");

function buildMultipartPayload(
  fields: Record<string, string>,
  file?: { name: string; content: Buffer; contentType: string },
) {
  const boundary = "----SimDeskTestBoundary7MA4YWxkTrZu0gW";
  const parts: Buffer[] = [];

  for (const [k, v] of Object.entries(fields)) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
        "utf8",
      ),
    );
  }
  if (file) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
        "utf8",
      ),
    );
    parts.push(file.content);
    parts.push(Buffer.from("\r\n", "utf8"));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`, "utf8"));

  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(parts),
  };
}

function createBillsPrismaStub(options?: {
  assets?: Array<{
    id: string;
    type: AssetType;
    status: AssetStatus;
    number: string | null;
    iccid: string | null;
    operator: string | null;
    plan: string | null;
    charge: number | null;
    holder?: { id: string; name: string; employeeId: string; department: string } | null;
  }>;
  historicalBills?: Array<{
    month: string;
    lines: Array<{
      assetId: string | null;
      normalizedNumber: string | null;
      rawNumber: string;
      billedAmount: number;
    }>;
  }>;
}) {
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

  const assets = options?.assets ?? [
    {
      id: "SIM-0419",
      type: AssetType.SIM,
      status: AssetStatus.ISSUED,
      number: "9900814738",
      iccid: "89911012000032000419",
      operator: "Airtel",
      plan: "Education 399",
      charge: 399,
      holder: { id: "P1", name: "Meera", employeeId: "HKBK-1", department: "CSE" },
    },
    {
      id: "SIM-0421",
      type: AssetType.SIM,
      status: AssetStatus.AVAILABLE,
      number: "9845018201",
      iccid: "89911012000032000421",
      operator: "Airtel",
      plan: "Campus 299",
      charge: 299,
      holder: null,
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
      holder: { id: "P2", name: "Rohit", employeeId: "HKBK-2", department: "B.Tech" },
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
      holder: null,
    },
    {
      id: "SIM-0347",
      type: AssetType.SIM,
      status: AssetStatus.ISSUED,
      number: "8884792160",
      iccid: "89911012000032000347",
      operator: "Airtel",
      plan: "Unlimited 249",
      charge: 249,
      holder: { id: "P3", name: "Faizan", employeeId: "HKBK-3", department: "BBA" },
    },
  ];

  const bills: Array<Record<string, unknown>> = [];
  const billLines: Array<Record<string, unknown>> = [];
  const savings: Array<Record<string, unknown>> = [];
  const columnMappings = new Map<string, Record<string, unknown>>();
  const activityLogs: Array<Record<string, unknown>> = [];

  for (const hb of options?.historicalBills ?? []) {
    const billId = `HIST-${hb.month}`;
    bills.push({
      id: billId,
      month: hb.month,
      status: BillStatus.COMPARED,
      provider: "Airtel",
      fileName: `${hb.month}.csv`,
      totalBilled: 0,
      totalExpected: 0,
      lineCount: hb.lines.length,
      uploadedAt: new Date(),
      comparedAt: new Date(),
    });
    hb.lines.forEach((l, i) => {
      billLines.push({
        id: `HIST-L-${hb.month}-${i}`,
        billId,
        lineNumber: i + 1,
        rawNumber: l.rawNumber,
        normalizedNumber: l.normalizedNumber,
        assetId: l.assetId,
        billedAmount: l.billedAmount,
        expectedAmount: l.billedAmount,
        category: BillLineCategory.MATCHED,
        reason: "Matched",
        uncertain: false,
        verified: false,
        reviewedAt: null,
        reviewedBy: null,
        verifiedAt: null,
        verifiedBy: null,
        manualNote: null,
        planText: null,
        taxAmount: null,
      });
    });
  }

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
        const sess = { id: `SESS-${seq++}`, revokedAt: null, ...data } as never;
        sessions.set((sess as { tokenHash: string }).tokenHash, sess);
        return sess;
      },
      findUnique: async ({ where }: { where: { tokenHash: string } }) => {
        const s = sessions.get(where.tokenHash);
        if (!s) return null;
        return { ...s, operator: operators.get(s.operatorId)! };
      },
    },
    asset: {
      findMany: async () => assets,
    },
    columnMapping: {
      findUnique: async ({ where }: { where: { provider: string } }) =>
        columnMappings.get(where.provider) ?? null,
      findMany: async () => Array.from(columnMappings.values()),
      upsert: async ({
        where,
        update,
        create,
      }: {
        where: { provider: string };
        update: Record<string, unknown>;
        create: Record<string, unknown>;
      }) => {
        const existing = columnMappings.get(where.provider);
        const rec = existing
          ? { ...existing, ...update, updatedAt: new Date() }
          : { id: `MAP-${seq++}`, ...create, createdAt: new Date(), updatedAt: new Date() };
        columnMappings.set(where.provider, rec);
        return rec;
      },
    },
    bill: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `BILL-${seq++}`,
          status: BillStatus.READING,
          statusMessage: null,
          ocrUsed: false,
          previewRows: null,
          parsedRows: null,
          columnMappingId: null,
          totalBilled: 0,
          totalExpected: 0,
          lineCount: 0,
          uploadedAt: new Date(),
          comparedAt: null,
          ...data,
        };
        bills.push(row);
        return row;
      },
      findUnique: async ({
        where,
        include,
      }: {
        where: { id: string };
        include?: Record<string, unknown>;
      }) => {
        const b = bills.find((x) => x.id === where.id);
        if (!b) return null;
        if (!include) return b;
        return {
          ...b,
          lines: billLines
            .filter((l) => l.billId === b.id)
            .map((l) => ({
              ...l,
              asset: assets.find((a) => a.id === l.assetId) ?? null,
            })),
          savings: savings.filter((s) => s.billId === b.id),
        };
      },
      findMany: async ({ where }: { where?: { month?: string } }) =>
        bills.filter((b) => (!where?.month ? true : b.month === where.month)),
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const b = bills.find((x) => x.id === where.id)!;
        Object.assign(b, data);
        return b;
      },
    },
    billLine: {
      findMany: async ({
        where,
      }: {
        where?: { bill?: { status?: BillStatus; month?: { lt?: string } } };
      }) =>
        billLines
          .filter((l) => {
            const b = bills.find((x) => x.id === l.billId);
            if (!b) return false;
            if (where?.bill?.status && b.status !== where.bill.status) return false;
            if (where?.bill?.month?.lt && !(String(b.month) < where.bill.month.lt)) return false;
            return true;
          })
          .map((l) => ({
            ...l,
            bill: { month: String(bills.find((x) => x.id === l.billId)!.month) },
          }))
          .sort((a, b) => (a.bill.month < b.bill.month ? 1 : -1)),
      findUnique: async ({ where }: { where: { id: string } }) => {
        const l = billLines.find((x) => x.id === where.id);
        if (!l) return null;
        const b = bills.find((x) => x.id === l.billId);
        return {
          ...l,
          bill: { month: b?.month ?? "", fileName: b?.fileName ?? "" },
        };
      },
      deleteMany: async ({ where }: { where: { billId: string } }) => {
        for (let i = billLines.length - 1; i >= 0; i--) {
          if (billLines[i]!.billId === where.billId) billLines.splice(i, 1);
        }
        return { count: 0 };
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `LINE-${seq++}`,
          manualNote: null,
          reviewedAt: null,
          reviewedBy: null,
          verified: false,
          verifiedAt: null,
          verifiedBy: null,
          ...data,
        };
        billLines.push(row);
        return {
          ...row,
          asset: assets.find((a) => a.id === row.assetId) ?? null,
        };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = billLines.find((x) => x.id === where.id)!;
        Object.assign(row, data);
        return {
          ...row,
          asset: assets.find((a) => a.id === row.assetId) ?? null,
        };
      },
    },
    saving: {
      deleteMany: async ({ where }: { where: { billId: string; status: SavingStatus } }) => {
        for (let i = savings.length - 1; i >= 0; i--) {
          if (savings[i]!.billId === where.billId && savings[i]!.status === where.status) {
            savings.splice(i, 1);
          }
        }
        return { count: 0 };
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `SAV-${seq++}`,
          realisedBillId: null,
          realisedMonth: null,
          realisedAt: null,
          createdAt: new Date(),
          ...data,
        };
        savings.push(row);
        return row;
      },
      findMany: async ({ where }: { where?: { status?: SavingStatus; month?: { lt?: string } } }) =>
        savings.filter((s) => {
          if (where?.status && s.status !== where.status) return false;
          if (where?.month?.lt && !(String(s.month) < where.month.lt)) return false;
          return true;
        }),
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = savings.find((x) => x.id === where.id)!;
        Object.assign(row, data);
        return row;
      },
    },
    activityLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        activityLogs.push(data);
        return data;
      },
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(stub),
  };

  return {
    prisma: stub as unknown as PrismaClient,
    state: { operators, assets, bills, billLines, savings, columnMappings, activityLogs },
  };
}

async function loginStubOperator(app: Awaited<ReturnType<typeof buildApp>>, prisma: PrismaClient) {
  const password = "BillTestPassword123!";
  const passwordHash = await hashPassword(password);
  await (
    prisma as unknown as { operator: { create: (x: unknown) => Promise<unknown> } }
  ).operator.create({
    data: {
      email: "bills-op@hkbk.edu.in",
      name: "Bills Operator",
      passwordHash,
    },
  });

  const loginRes = await app.inject({
    method: "POST",
    url: "/auth/login",
    payload: { email: "bills-op@hkbk.edu.in", password },
  });
  expect(loginRes.statusCode).toBe(200);
  const csrfToken = loginRes.json().csrfToken as string;
  const cookie = String(loginRes.headers["set-cookie"]).split(";")[0]!;
  return { cookie, csrfToken };
}

describe("Bills parsing, matching, savings lifecycle, and scanned PDF handling", () => {
  const apps: Array<{ close: () => Promise<void> }> = [];

  afterEach(async () => {
    while (apps.length > 0) {
      await apps.pop()?.close();
    }
    rmSync(TEST_UPLOAD_DIR, { recursive: true, force: true });
  });

  it("normalizes numbers to last 10 digits and parses CSV, XLSX, and text PDF fixtures", async () => {
    expect(normalizeLast10Digits("+91 98450-18201")).toBe("9845018201");
    expect(normalizeLast10Digits("06362038917")).toBe("6362038917");

    const csvRes = await parseBillBuffer({
      extension: ".csv",
      buffer: readFileSync(path.join(FIXTURES_DIR, "sample-bill.csv")),
    });
    expect(csvRes.kind).toBe("PARSED");
    if (csvRes.kind === "PARSED") {
      expect(csvRes.parsedRows).toHaveLength(5);
      expect(csvRes.parsedRows[1]?.normalizedNumber).toBe("9900814738");
      expect(csvRes.totalBilled).toBe(1745);
    }

    const xlsxRes = await parseBillBuffer({
      extension: ".xlsx",
      buffer: readFileSync(path.join(FIXTURES_DIR, "sample-bill.xlsx")),
    });
    expect(xlsxRes.kind).toBe("PARSED");
    if (xlsxRes.kind === "PARSED") {
      expect(xlsxRes.parsedRows).toHaveLength(4);
      expect(xlsxRes.totalBilled).toBe(1596);
    }

    const pdfRes = await parseBillBuffer({
      extension: ".pdf",
      buffer: readFileSync(path.join(FIXTURES_DIR, "sample-bill-text.pdf")),
    });
    expect(pdfRes.kind).toBe("PARSED");
    if (pdfRes.kind === "PARSED") {
      expect(pdfRes.parsedRows).toHaveLength(3);
      expect(pdfRes.parsedRows.map((r) => r.normalizedNumber)).toEqual([
        "9845018201",
        "9900814738",
        "6362038917",
      ]);
      expect(pdfRes.totalBilled).toBe(1247);
    }
  });

  it("returns SCANNED for image-only PDFs by default and supports optional OCR behind feature flag", async () => {
    const scannedBuf = readFileSync(path.join(FIXTURES_DIR, "sample-bill-scanned.pdf"));

    const defaultRes = await parseBillBuffer({
      extension: ".pdf",
      buffer: scannedBuf,
      enableOcr: false,
    });
    expect(defaultRes.kind).toBe("SCANNED");
    if (defaultRes.kind === "SCANNED") {
      expect(defaultRes.message.toLowerCase()).toContain("scanned");
    }

    const ocrRes = await parseBillBuffer({
      extension: ".pdf",
      buffer: scannedBuf,
      enableOcr: true,
      ocrExtract: async () => "9845018201 Campus 299 299.00\n9900814738 Education 399 399.00",
    });
    expect(ocrRes.kind).toBe("PARSED");
    if (ocrRes.kind === "PARSED") {
      expect(ocrRes.ocrUsed).toBe(true);
      expect(ocrRes.parsedRows).toHaveLength(2);
    }
  });

  it("handles NEEDS_MAPPING, saves ColumnMapping for reuse, compares all exception types, and transitions savings PENDING -> REALISED", async () => {
    const env = parseEnv({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://simdesk@localhost:5432/simdesk",
      UPLOAD_DIR: TEST_UPLOAD_DIR,
    });

    const { prisma, state } = createBillsPrismaStub({
      historicalBills: [
        {
          month: "2026-09",
          lines: [
            {
              assetId: "SIM-0419",
              normalizedNumber: "9900814738",
              rawNumber: "9900814738",
              billedAmount: 399,
            },
          ],
        },
        {
          month: "2026-10",
          lines: [
            {
              assetId: "SIM-0419",
              normalizedNumber: "9900814738",
              rawNumber: "9900814738",
              billedAmount: 399,
            },
          ],
        },
      ],
    });

    const app = await buildApp({
      env,
      prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    apps.push(app);

    const { cookie, csrfToken } = await loginStubOperator(app, prisma);

    // 1. Missing month returns "No bill uploaded" + banner
    const emptyMonth = await app.inject({
      method: "GET",
      url: "/bills?month=2026-01",
      headers: { cookie },
    });
    expect(emptyMonth.statusCode).toBe(200);
    expect(emptyMonth.json().status).toBe("No bill uploaded");
    expect(emptyMonth.json().banner).toBe(BILL_NO_USAGE_BANNER);

    // 2. Upload ambiguous CSV -> NEEDS_MAPPING with preview
    const ambiguousMp = buildMultipartPayload(
      { month: "2026-11", provider: "HKBK-TestCo" },
      {
        name: "ambiguous-bill.csv",
        content: readFileSync(path.join(FIXTURES_DIR, "ambiguous-bill.csv")),
        contentType: "text/csv",
      },
    );
    const ambiguousUpload = await app.inject({
      method: "POST",
      url: "/bills",
      headers: { cookie, "x-csrf-token": csrfToken, "content-type": ambiguousMp.contentType },
      payload: ambiguousMp.body,
    });
    expect(ambiguousUpload.statusCode).toBe(201);
    expect(ambiguousUpload.json().bill.status).toBe(BillStatus.NEEDS_MAPPING);
    expect(ambiguousUpload.json().preview.headers).toEqual(["ColA", "ColB", "ColC"]);

    // 3. Save mapping for reuse -> transitions bill to PARSED
    const ambiguousBillId = ambiguousUpload.json().bill.id as string;
    const mapRes = await app.inject({
      method: "POST",
      url: `/bills/${ambiguousBillId}/mapping`,
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: {
        provider: "HKBK-TestCo",
        numberColumn: "ColA",
        amountColumn: "ColC",
        planColumn: "ColB",
      },
    });
    expect(mapRes.statusCode).toBe(200);
    expect(mapRes.json().bill.status).toBe(BillStatus.PARSED);
    expect(state.columnMappings.has("HKBK-TestCo")).toBe(true);

    // Upload same ambiguous header layout for same provider -> automatically PARSED via saved mapping
    const reusedUpload = await app.inject({
      method: "POST",
      url: "/bills",
      headers: { cookie, "x-csrf-token": csrfToken, "content-type": ambiguousMp.contentType },
      payload: ambiguousMp.body,
    });
    expect(reusedUpload.statusCode).toBe(201);
    expect(reusedUpload.json().bill.status).toBe(BillStatus.PARSED);

    // 4. Upload Month 1 (2026-11) CSV bill with idle SIM (8073149552), unexpected (9845018201), unmatched (6362038917)
    const novMp = buildMultipartPayload(
      { month: "2026-11", provider: "Jio" },
      {
        name: "sample-bill.csv",
        content: readFileSync(path.join(FIXTURES_DIR, "sample-bill.csv")),
        contentType: "text/csv",
      },
    );
    const novRes = await app.inject({
      method: "POST",
      url: "/bills",
      headers: { cookie, "x-csrf-token": csrfToken, "content-type": novMp.contentType },
      payload: novMp.body,
    });
    expect(novRes.statusCode).toBe(201);
    expect(novRes.json().bill.status).toBe(BillStatus.PARSED);

    const novCompare = await app.inject({
      method: "POST",
      url: `/bills/${novRes.json().bill.id}/compare`,
      headers: { cookie, "x-csrf-token": csrfToken },
    });
    expect(novCompare.statusCode).toBe(200);
    expect(novCompare.json().banner).toBe(BILL_NO_USAGE_BANNER);

    const reasons = (
      novCompare.json().lines as Array<{ reason: string; actionHint: string | null }>
    ).map((l) => l.reason);
    expect(reasons).toContain("Matched");
    expect(reasons).toContain("Billed while idle");
    expect(reasons).toContain("Unexpected charge");
    expect(reasons).toContain("Not in inventory");
    expect(reasons).toContain("Registered but not billed");
    // Idle SIM is NEVER auto-deactivated or altered
    expect(state.assets.find((a) => a.id === "SIM-0381")?.status).toBe(AssetStatus.INACTIVE);
    expect(state.assets.find((a) => a.id === "SIM-0421")?.status).toBe(AssetStatus.AVAILABLE);

    // Uncertain lines carry "Verify manually"
    const idleLine = (
      novCompare.json().lines as Array<{ id: string; reason: string; actionHint: string }>
    ).find((l) => l.reason === "Billed while idle")!;
    expect(idleLine.actionHint).toBe("Verify manually");

    // Review & Mark verified logged to ActivityLog
    const reviewRes = await app.inject({
      method: "POST",
      url: `/bill-lines/${idleLine.id}/review`,
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: { note: "Checking with provider" },
    });
    expect(reviewRes.statusCode).toBe(200);
    const verifyRes = await app.inject({
      method: "POST",
      url: `/bill-lines/${idleLine.id}/verify`,
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: { note: "Confirmed cancellation requested" },
    });
    expect(verifyRes.statusCode).toBe(200);
    expect(verifyRes.json().line.verified).toBe(true);
    expect(state.activityLogs.some((l) => l.action === "Bill line reviewed")).toBe(true);
    expect(state.activityLogs.some((l) => l.action === "Bill line verified")).toBe(true);

    // Savings from Nov are PENDING
    const savBefore = await app.inject({
      method: "GET",
      url: "/savings",
      headers: { cookie },
    });
    expect(savBefore.statusCode).toBe(200);
    expect(savBefore.json().totals.pendingCount).toBeGreaterThanOrEqual(3);
    expect(savBefore.json().totals.realisedCount).toBe(0);

    // 5. Upload Month 2 (2026-12) XLSX where idle/unmatched charges are GONE + unusually high + duplicate
    const decMp = buildMultipartPayload(
      { month: "2026-12", provider: "Jio" },
      {
        name: "sample-bill.xlsx",
        content: readFileSync(path.join(FIXTURES_DIR, "sample-bill.xlsx")),
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    );
    const decRes = await app.inject({
      method: "POST",
      url: "/bills",
      headers: { cookie, "x-csrf-token": csrfToken, "content-type": decMp.contentType },
      payload: decMp.body,
    });
    expect(decRes.statusCode).toBe(201);

    const decCompare = await compareBillWithInventory(
      prisma,
      decRes.json().bill.id,
      "Bills Operator",
    );
    const decReasons = decCompare.lines.map((l) => l.reason);
    expect(decReasons).toContain("Unusually high");
    expect(decReasons).toContain("Duplicate charge");
    // Because SIM-0381 (8073149552) and 6362038917 no longer appear in 2026-12, those PENDING savings become REALISED!
    expect(decCompare.summary.savingsRealisedCount).toBeGreaterThanOrEqual(2);
    expect(
      state.savings.some(
        (s) => s.normalizedNumber === "8073149552" && s.status === SavingStatus.REALISED,
      ),
    ).toBe(true);
    expect(state.activityLogs.some((l) => l.action === "Saving realised")).toBe(true);
  });

  it("returns SCANNED via HTTP upload for scanned PDF and rejects invalid extension", async () => {
    const env = parseEnv({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://simdesk@localhost:5432/simdesk",
      UPLOAD_DIR: TEST_UPLOAD_DIR,
    });
    const { prisma } = createBillsPrismaStub();
    const app = await buildApp({
      env,
      prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    apps.push(app);
    const { cookie, csrfToken } = await loginStubOperator(app, prisma);

    const scannedMp = buildMultipartPayload(
      { month: "2026-12" },
      {
        name: "scanned.pdf",
        content: readFileSync(path.join(FIXTURES_DIR, "sample-bill-scanned.pdf")),
        contentType: "application/pdf",
      },
    );
    const scannedUpload = await app.inject({
      method: "POST",
      url: "/bills",
      headers: { cookie, "x-csrf-token": csrfToken, "content-type": scannedMp.contentType },
      payload: scannedMp.body,
    });
    expect(scannedUpload.statusCode).toBe(201);
    expect(scannedUpload.json().bill.status).toBe(BillStatus.SCANNED);
    expect(scannedUpload.json().bill.statusMessage.toLowerCase()).toContain("scanned");

    const badMp = buildMultipartPayload(
      { month: "2026-12" },
      {
        name: "notes.txt",
        content: Buffer.from("not a bill"),
        contentType: "text/plain",
      },
    );
    const badRes = await app.inject({
      method: "POST",
      url: "/bills",
      headers: { cookie, "x-csrf-token": csrfToken, "content-type": badMp.contentType },
      payload: badMp.body,
    });
    expect(badRes.statusCode).toBe(400);
  });
});
