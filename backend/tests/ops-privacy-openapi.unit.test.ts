import { AssetStatus, BillStatus, NotificationStatus, type PrismaClient } from "@prisma/client";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { dispatchOperationalAlert, MetricsRegistry } from "../src/lib/metrics.js";
import { createOperatorUser } from "../src/scripts/user-create.js";

function createOpsPrivacyStub() {
  let seq = 1;
  const nextId = (p: string) => `${p}-${seq++}`;

  const operators: Array<Record<string, unknown>> = [];
  const sessions: Array<Record<string, unknown>> = [];
  const employees = [
    {
      id: "emp-1",
      name: "Meera Nair",
      employeeId: "HKBK-EMP-444",
      department: "B.Tech",
      designation: "Assistant Professor",
      mobile: "9845012345",
      optedOut: false,
      createdAt: new Date("2026-01-10T09:00:00Z"),
    },
  ];
  const assets = [
    {
      id: "SIM-0421",
      status: AssetStatus.ISSUED,
      holderId: "emp-1",
    },
  ];
  const assignments = [
    {
      id: "asgn-1",
      assetId: "SIM-0421",
      employeeId: "emp-1",
      issuedAt: new Date("2026-02-01T09:00:00Z"),
      dueDate: new Date("2026-03-01T09:00:00Z"),
      returnedAt: null as Date | null,
      condition: null,
      asset: { id: "SIM-0421", type: "SIM", status: "ISSUED", operator: "Airtel", device: null },
    },
  ];
  const notifications = [
    {
      id: "not-1",
      employeeId: "emp-1",
      channel: "WHATSAPP",
      template: "due_reminder",
      payload: { employeeName: "Meera Nair", mobile: "9845012345" } as Record<string, unknown>,
      status: NotificationStatus.FAILED,
      sentAt: null,
      createdAt: new Date("2026-02-15T09:00:00Z"),
    },
  ];
  const bills = [{ id: "bill-1", status: BillStatus.FAILED }];
  const capabilityTokens = [{ id: "cap-1", employeeId: "emp-1", revokedAt: null as Date | null }];
  const handovers = [
    {
      id: "ho-1",
      submittedEmployeeId: "HKBK-EMP-444",
      submittedName: "Meera Nair",
      submittedDesignation: "Assistant Professor",
      submittedMobile: "9845012345",
      state: "APPROVED",
    },
  ];
  const handoverBatches = [
    {
      id: "hb-1",
      submittedEmployeeId: "HKBK-EMP-444",
      submittedName: "Meera Nair",
      submittedDesignation: "Assistant Professor",
      submittedMobile: "9845012345",
    },
  ];
  const settings: Array<{ key: string; value: unknown }> = [];
  const logs: Array<{
    id: string;
    action: string;
    assetRef: string;
    details: string;
    actor: string;
  }> = [];

  const txClient = {
    operator: {
      findUnique: async ({ where }: { where: { email?: string; id?: string } }) =>
        operators.find((o) => (where.email ? o.email === where.email : o.id === where.id)) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: nextId("op"), createdAt: new Date(), updatedAt: new Date(), ...data };
        operators.push(row);
        return row;
      },
    },
    operatorSession: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: nextId("sess"), createdAt: new Date(), revokedAt: null, ...data };
        sessions.push(row);
        return row;
      },
      findUnique: async ({ where }: { where: { tokenHash: string } }) => {
        const row = sessions.find((s) => s.tokenHash === where.tokenHash);
        if (!row) return null;
        return { ...row, operator: operators.find((o) => o.id === row.operatorId) };
      },
    },
    asset: {
      count: async ({ where }: { where?: { holderId?: string; status?: AssetStatus } } = {}) =>
        assets.filter(
          (a) =>
            (!where?.holderId || a.holderId === where.holderId) &&
            (!where?.status || a.status === where.status),
        ).length,
    },
    employee: {
      findFirst: async ({ where }: { where: { OR: Array<Record<string, unknown>> } }) =>
        employees.find((e) =>
          where.OR.some(
            (clause) =>
              (clause.id && e.id === clause.id) ||
              (clause.employeeId &&
                e.employeeId.toLowerCase() ===
                  String((clause.employeeId as { equals: string }).equals).toLowerCase()),
          ),
        ) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const found = employees.find((e) => e.id === where.id)!;
        Object.assign(found, data);
        return found;
      },
    },
    assignment: {
      findMany: async ({ where }: { where: { employeeId: string } }) =>
        assignments.filter((a) => a.employeeId === where.employeeId),
    },
    reminder: {
      findMany: async () => [],
    },
    notification: {
      count: async ({ where }: { where?: { status?: NotificationStatus } } = {}) =>
        notifications.filter((n) => !where?.status || n.status === where.status).length,
      findMany: async ({ where }: { where: { employeeId: string } }) =>
        notifications.filter((n) => n.employeeId === where.employeeId),
      updateMany: async ({
        where,
        data,
      }: {
        where: { employeeId: string };
        data: { payload: Record<string, unknown> };
      }) => {
        let count = 0;
        for (const n of notifications) {
          if (n.employeeId === where.employeeId) {
            n.payload = data.payload;
            count++;
          }
        }
        return { count };
      },
    },
    bill: {
      count: async ({ where }: { where?: { status?: BillStatus } } = {}) =>
        bills.filter((b) => !where?.status || b.status === where.status).length,
    },
    transferSession: {
      count: async () => 0,
    },
    handover: {
      count: async () => 0,
      updateMany: async ({
        where,
        data,
      }: {
        where: { submittedEmployeeId: string };
        data: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const h of handovers) {
          if (h.submittedEmployeeId === where.submittedEmployeeId) {
            Object.assign(h, data);
            count++;
          }
        }
        return { count };
      },
    },
    handoverBatch: {
      updateMany: async ({
        where,
        data,
      }: {
        where: { submittedEmployeeId: string };
        data: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const b of handoverBatches) {
          if (b.submittedEmployeeId === where.submittedEmployeeId) {
            Object.assign(b, data);
            count++;
          }
        }
        return { count };
      },
    },
    capabilityToken: {
      updateMany: async ({
        where,
        data,
      }: {
        where: { employeeId: string; revokedAt: null };
        data: { revokedAt: Date };
      }) => {
        let count = 0;
        for (const c of capabilityTokens) {
          if (c.employeeId === where.employeeId && c.revokedAt === null) {
            c.revokedAt = data.revokedAt;
            count++;
          }
        }
        return { count };
      },
    },
    setting: {
      findUnique: async ({ where }: { where: { key: string } }) =>
        settings.find((s) => s.key === where.key) ?? null,
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { key: string };
        create: { key: string; value: unknown };
        update: { value: unknown };
      }) => {
        const existing = settings.find((s) => s.key === where.key);
        if (existing) {
          existing.value = update.value;
          return existing;
        }
        const row = { key: create.key, value: create.value };
        settings.push(row);
        return row;
      },
    },
    activityLog: {
      create: async ({
        data,
      }: {
        data: { action: string; assetRef?: string; details: string; actor: string };
      }) => {
        const row = {
          id: nextId("log"),
          action: data.action,
          assetRef: data.assetRef ?? "—",
          details: data.details,
          actor: data.actor,
        };
        logs.push(row);
        return row;
      },
    },
  };

  const prisma = {
    ...txClient,
    $transaction: async <T>(fn: (tx: typeof txClient) => Promise<T>) => fn(txClient),
  } as unknown as PrismaClient;

  return { prisma, employees, assets, notifications, capabilityTokens, handovers, logs };
}

describe("Operations, India DPDP Privacy, Pino Log Redaction, and OpenAPI", () => {
  const apps: Array<{ close: () => Promise<void> }> = [];
  const env = parseEnv({
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://simdesk@localhost:5432/simdesk",
    PUBLIC_APP_URL: "https://simdesk.hkbk.edu",
    COOKIE_SECURE: "false",
  });

  afterEach(async () => {
    while (apps.length > 0) {
      await apps.pop()?.close();
    }
  });

  it("exposes /metrics, /ops/alerts, DPDP export/retention/delete guards, and redacts personal data from logs", async () => {
    const stub = createOpsPrivacyStub();
    const metrics = new MetricsRegistry();
    const chunks: string[] = [];
    const logStream = new PassThrough();
    logStream.on("data", (chunk: Buffer) => chunks.push(chunk.toString("utf8")));

    const app = await buildApp({
      env,
      prisma: stub.prisma,
      metrics,
      logger: true,
      logStream,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    apps.push(app);

    await createOperatorUser(stub.prisma, {
      email: "ops.privacy@hkbk.edu.in",
      name: "Ops Privacy Operator",
      password: "StrongOpsPassword!2026",
    });

    const loginRes = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "ops.privacy@hkbk.edu.in", password: "StrongOpsPassword!2026" },
    });
    expect(loginRes.statusCode).toBe(200);
    const cookie = loginRes.headers["set-cookie"]!.toString().split(";")[0];
    const csrf = loginRes.json().csrfToken as string;

    // 1. /metrics returns Prometheus exposition including live asset/failure counts
    const metricsRes = await app.inject({ method: "GET", url: "/metrics" });
    expect(metricsRes.statusCode).toBe(200);
    expect(metricsRes.headers["content-type"]).toContain("text/plain");
    expect(metricsRes.body).toContain("simdesk_assets_total 1");
    expect(metricsRes.body).toContain("simdesk_assets_issued 1");
    expect(metricsRes.body).toContain("simdesk_notifications_failed_total 1");
    expect(metricsRes.body).toContain("simdesk_bills_failed_total 1");

    // 2. /ops/alerts highlights failed notification & bill parse
    const alertsRes = await app.inject({
      method: "GET",
      url: "/ops/alerts",
      headers: { cookie },
    });
    expect(alertsRes.statusCode).toBe(200);
    expect(alertsRes.json().ok).toBe(false);
    expect(alertsRes.json().status).toBe("degraded");
    expect(alertsRes.json().counts).toEqual({
      failedNotifications: 1,
      failedBills: 1,
      failedJobs: 0,
    });

    // Structured alert log omits personal data
    await dispatchOperationalAlert({ ALERT_WEBHOOK_URL: undefined }, app.log, metrics, {
      kind: "failed_job",
      severity: "critical",
      summary: "parse-bill worker timed out",
      count: 1,
      ts: new Date().toISOString(),
    });

    // 3. DPDP retention policy GET + PUT + ActivityLog
    const getRet = await app.inject({
      method: "GET",
      url: "/privacy/retention",
      headers: { cookie },
    });
    expect(getRet.statusCode).toBe(200);
    expect(getRet.json().policy.auditLogDays).toBe(2555);

    const putRet = await app.inject({
      method: "PUT",
      url: "/privacy/retention",
      headers: { cookie, "x-csrf-token": csrf },
      payload: {
        auditLogDays: 2555,
        scanEventDays: 180,
        notificationDays: 90,
        formerEmployeeGraceDays: 60,
        billFileDays: 1095,
      },
    });
    expect(putRet.statusCode).toBe(200);
    expect(putRet.json().policy.scanEventDays).toBe(180);

    // 4. DPDP employee export returns principal bundle + logs export
    const exportRes = await app.inject({
      method: "GET",
      url: "/employees/emp-1/privacy/export",
      headers: { cookie },
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.json().principal.mobileMasked).toBe("98450 ••• 345");
    expect(exportRes.json().assignments).toHaveLength(1);
    expect(stub.logs.some((l) => l.action === "Employee data exported")).toBe(true);

    // 5. DPDP delete blocks 409 while Issued asset is still held
    const blockedDel = await app.inject({
      method: "POST",
      url: "/employees/emp-1/privacy/delete",
      headers: { cookie, "x-csrf-token": csrf },
      payload: { confirm: true, reason: "Employee relieved" },
    });
    expect(blockedDel.statusCode).toBe(409);

    // Mark asset returned -> delete now anonymizes Employee, CapabilityToken, Handover, Notification
    stub.assets[0].status = AssetStatus.AVAILABLE;
    stub.assets[0].holderId = "";

    const allowedDel = await app.inject({
      method: "POST",
      url: "/employees/emp-1/privacy/delete",
      headers: { cookie, "x-csrf-token": csrf },
      payload: { confirm: true, reason: "Employee relieved and cleared" },
    });
    expect(allowedDel.statusCode).toBe(200);
    expect(allowedDel.json().erased).toBe(true);
    expect(stub.employees[0].name).toBe("Erased Employee");
    expect(stub.employees[0].mobile).toBe("0000000000");
    expect(stub.capabilityTokens[0].revokedAt).not.toBeNull();
    expect(stub.handovers[0].submittedMobile).toBeNull();
    expect(stub.notifications[0].payload).toEqual({ redacted: true, reason: "DPDP_ERASURE" });
    expect(stub.logs.some((l) => l.action === "Employee personal data erased")).toBe(true);

    // 6. Verify structured log stream never wrote credentials or PII
    const combinedLogs = chunks.join("");
    expect(combinedLogs).not.toContain("StrongOpsPassword!2026");
    expect(combinedLogs).not.toContain("9845012345");
  });

  it("serves generated OpenAPI 3.1 document at /openapi.json matching docs/openapi.json", async () => {
    const stub = createOpsPrivacyStub();
    const app = await buildApp({
      env,
      prisma: stub.prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    apps.push(app);

    const res = await app.inject({ method: "GET", url: "/openapi.json" });
    expect(res.statusCode).toBe(200);
    const liveDoc = res.json();
    expect(liveDoc.openapi).toBe("3.1.0");
    expect(liveDoc.paths["/s/{assetId}"]).toBeDefined();
    expect(liveDoc.paths["/metrics"]).toBeDefined();
    expect(liveDoc.paths["/ops/alerts"]).toBeDefined();
    expect(liveDoc.paths["/privacy/retention"]).toBeDefined();
    expect(liveDoc.paths["/employees/{id}/privacy/export"]).toBeDefined();
    expect(liveDoc.paths["/employees/{id}/privacy/delete"]).toBeDefined();

    const committedDoc = JSON.parse(
      readFileSync(path.resolve(process.cwd(), "..", "docs", "openapi.json"), "utf8"),
    );
    expect(liveDoc).toEqual(committedDoc);
  });
});
