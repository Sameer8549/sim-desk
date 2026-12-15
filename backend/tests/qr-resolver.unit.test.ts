import {
  AssetStatus,
  AssetType,
  HandoverKind,
  HandoverState,
  TransferState,
  type PrismaClient,
} from "@prisma/client";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { HandoverEventBus, type HandoverEventPayload } from "../src/lib/events.js";
import { registerQrResolverRoutes } from "../src/routes/qr-resolver.js";
import { createOperatorUser } from "../src/scripts/user-create.js";

function createResolverStub() {
  let idSeq = 1;
  const nextId = (prefix: string) => `${prefix}-${idSeq++}`;

  const operators: Array<Record<string, unknown>> = [];
  const sessions: Array<Record<string, unknown>> = [];
  const employees = [
    {
      id: "P1",
      name: "Dr. Principal",
      employeeId: "HKBK-EMP-00112",
      department: "Degree",
      designation: "Principal",
      mobile: "9900814738",
      optedOut: false,
      departmentId: "dept-1",
    },
  ];
  const departments = [{ id: "dept-1", name: "Degree" }];
  const assets = [
    {
      id: "SIM-0421",
      type: AssetType.SIM,
      status: AssetStatus.AVAILABLE,
      number: "9845018201",
      iccid: "89911012000032000421",
      operator: "Airtel",
      plan: "Campus 299",
      charge: 299,
      device: null,
      imei: null,
      serial: null,
      purchaseDate: null,
      registeredAt: new Date("2026-06-01T09:00:00Z"),
      department: "Degree",
      departmentId: "dept-1",
      holderId: null as string | null,
      holder: null as (typeof employees)[number] | null,
      issuedAt: null as Date | null,
      dueDate: null as Date | null,
    },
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
      registeredAt: new Date("2026-06-01T09:00:00Z"),
      department: "Degree",
      departmentId: "dept-1",
      holderId: "P1",
      holder: employees[0],
      issuedAt: new Date("2026-10-01T09:00:00Z"),
      dueDate: new Date("2026-12-30T09:00:00Z"),
    },
    {
      id: "SIM-0420",
      type: AssetType.SIM,
      status: AssetStatus.AVAILABLE,
      number: "9845018202",
      iccid: "89911012000032000420",
      operator: "Jio",
      plan: "Data 199",
      charge: 199,
      device: null,
      imei: null,
      serial: null,
      purchaseDate: null,
      registeredAt: new Date("2026-06-01T09:00:00Z"),
      department: null,
      departmentId: null,
      holderId: null,
      holder: null,
      issuedAt: null,
      dueDate: null,
    },
  ];
  const batches: Array<Record<string, unknown>> = [];
  const handovers: Array<{
    id: string;
    token: string;
    assetId: string;
    kind: HandoverKind;
    codeHash: string;
    state: HandoverState;
    attempts: number;
    createdAt: Date;
    expiresAt: Date;
    submittedAt: Date | null;
    submittedName: string | null;
    submittedEmployeeId: string | null;
    submittedDepartment: string | null;
    submittedDesignation: string | null;
    submittedMobile: string | null;
    rejectReason: string | null;
    approvedBy: string | null;
    batchId: string | null;
  }> = [];
  const transferSessions: Array<{
    id: string;
    assetId: string;
    fromEmployeeId: string;
    releaseHandoverId: string;
    receiveHandoverId: string;
    state: TransferState;
    approvedBy: string | null;
    approvedAt: Date | null;
    createdAt: Date;
  }> = [];
  const assignments: Array<Record<string, unknown>> = [];
  const logs: Array<Record<string, unknown>> = [];
  const scanEvents: Array<{
    id: string;
    ts: Date;
    assetId: string;
    outcome: string;
    ipHash: string;
  }> = [];

  function matchWhere<T extends Record<string, unknown>>(row: T, where?: Record<string, unknown>) {
    if (!where) return true;
    for (const [k, v] of Object.entries(where)) {
      if (v === undefined) continue;
      if (k === "OR" && Array.isArray(v)) {
        if (!v.some((sub) => matchWhere(row, sub as Record<string, unknown>))) return false;
        continue;
      }
      if (v && typeof v === "object" && !(v instanceof Date)) {
        const cond = v as { in?: unknown[]; gt?: Date; lte?: Date };
        if (cond.in && !cond.in.includes(row[k])) return false;
        if (cond.gt && !(row[k] instanceof Date && (row[k] as Date) > cond.gt)) return false;
        if (cond.lte && !(row[k] instanceof Date && (row[k] as Date) <= cond.lte)) return false;
        continue;
      }
      if (row[k] !== v) return false;
    }
    return true;
  }

  function hydrateHandover(h: (typeof handovers)[number], include?: Record<string, unknown>) {
    const out: Record<string, unknown> = { ...h };
    if (include?.asset) {
      out.asset = assets.find((a) => a.id === h.assetId) ?? null;
    }
    if (include?.releaseForTransfer) {
      const ts = transferSessions.find((t) => t.releaseHandoverId === h.id) ?? null;
      out.releaseForTransfer = ts
        ? { ...ts, fromEmployee: employees.find((e) => e.id === ts.fromEmployeeId) ?? null }
        : null;
    }
    if (include?.receiveForTransfer) {
      out.receiveForTransfer = transferSessions.find((t) => t.receiveHandoverId === h.id) ?? null;
    }
    if (include?.batch) {
      out.batch = batches.find((b) => b.id === h.batchId) ?? null;
    }
    return out;
  }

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
        return {
          ...row,
          operator: operators.find((o) => o.id === row.operatorId),
        };
      },
    },
    department: {
      upsert: async ({ where, create }: { where: { name: string }; create: { name: string } }) => {
        const existing = departments.find((d) => d.name === where.name);
        if (existing) return existing;
        const row = { id: nextId("dept"), name: create.name };
        departments.push(row);
        return row;
      },
    },
    employee: {
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { employeeId: string };
        create: Record<string, unknown>;
        update: Record<string, unknown>;
      }) => {
        const existing = employees.find((e) => e.employeeId === where.employeeId);
        if (existing) {
          Object.assign(existing, update);
          return existing;
        }
        const row = {
          id: nextId("emp"),
          optedOut: false,
          designation: null,
          departmentId: null,
          ...create,
        } as (typeof employees)[number];
        employees.push(row);
        return row;
      },
    },
    asset: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        assets.find((a) => a.id === where.id) ?? null,
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        const found = assets.find((a) => a.id === where.id);
        if (!found) throw new Error("Not found");
        return found;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const a of assets) {
          if (matchWhere(a as unknown as Record<string, unknown>, where)) {
            Object.assign(a, data);
            a.holder = a.holderId ? (employees.find((e) => e.id === a.holderId) ?? null) : null;
            count++;
          }
        }
        return { count };
      },
    },
    handoverBatch: {
      create: async ({
        data,
      }: {
        data: Record<string, unknown> & { items?: { create?: Record<string, unknown> } };
      }) => {
        const { items, ...rest } = data;
        const row = {
          id: nextId("batch"),
          attempts: 0,
          createdAt: new Date(),
          submittedAt: null,
          items: items?.create ? [{ id: nextId("hi"), ...items.create }] : [],
          ...rest,
        };
        batches.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = batches.find((b) => b.id === where.id);
        if (row) Object.assign(row, data);
        return row;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const b of batches) {
          if (matchWhere(b, where)) {
            Object.assign(b, data);
            count++;
          }
        }
        return { count };
      },
    },
    handoverItem: {
      updateMany: async () => ({ count: 1 }),
    },
    handover: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: nextId("ho"),
          attempts: 0,
          createdAt: new Date(),
          submittedAt: null,
          submittedName: null,
          submittedEmployeeId: null,
          submittedDepartment: null,
          submittedDesignation: null,
          submittedMobile: null,
          rejectReason: null,
          approvedBy: null,
          batchId: null,
          ...data,
        } as (typeof handovers)[number];
        handovers.push(row);
        return row;
      },
      findFirst: async ({
        where,
        include,
      }: {
        where?: Record<string, unknown>;
        include?: Record<string, unknown>;
      }) => {
        const list = [...handovers]
          .reverse()
          .filter((h) => matchWhere(h as unknown as Record<string, unknown>, where));
        return list[0] ? hydrateHandover(list[0], include) : null;
      },
      findUnique: async ({
        where,
        include,
      }: {
        where: { id?: string; token?: string };
        include?: Record<string, unknown>;
      }) => {
        const found = handovers.find((h) =>
          where.id ? h.id === where.id : h.token === where.token,
        );
        return found ? hydrateHandover(found, include) : null;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const found = handovers.find((h) => h.id === where.id);
        if (found) Object.assign(found, data);
        return found;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const h of handovers) {
          if (matchWhere(h as unknown as Record<string, unknown>, where)) {
            Object.assign(h, data);
            count++;
          }
        }
        return { count };
      },
      findMany: async ({
        where,
        include,
      }: {
        where?: Record<string, unknown>;
        include?: Record<string, unknown>;
      }) =>
        [...handovers]
          .reverse()
          .filter((h) => matchWhere(h as unknown as Record<string, unknown>, where))
          .map((h) => hydrateHandover(h, include)),
    },
    transferSession: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: nextId("ts"),
          createdAt: new Date(),
          approvedBy: null,
          approvedAt: null,
          ...data,
        } as (typeof transferSessions)[number];
        transferSessions.push(row);
        return row;
      },
      findFirst: async ({ where }: { where?: Record<string, unknown> }) => {
        const found = [...transferSessions]
          .reverse()
          .find((t) => matchWhere(t as unknown as Record<string, unknown>, where));
        if (!found) return null;
        return {
          ...found,
          releaseHandover: handovers.find((h) => h.id === found.releaseHandoverId)!,
          receiveHandover: handovers.find((h) => h.id === found.receiveHandoverId)!,
          fromEmployee: employees.find((e) => e.id === found.fromEmployeeId)!,
        };
      },
      findFirstOrThrow: async ({ where }: { where: Record<string, unknown> }) => {
        const row = transferSessions.find((t) =>
          matchWhere(t as unknown as Record<string, unknown>, where),
        );
        if (!row) throw new Error("Not found");
        return {
          ...row,
          releaseHandover: handovers.find((h) => h.id === row.releaseHandoverId)!,
          receiveHandover: handovers.find((h) => h.id === row.receiveHandoverId)!,
          fromEmployee: employees.find((e) => e.id === row.fromEmployeeId)!,
        };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = transferSessions.find((t) => t.id === where.id);
        if (row) Object.assign(row, data);
        return row;
      },
    },
    assignment: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: nextId("asgn"), ...data };
        assignments.push(row);
        return row;
      },
      updateMany: async () => ({ count: 1 }),
    },
    activityLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: nextId("log"), ts: new Date(), ...data };
        logs.push(row);
        return row;
      },
    },
    scanEvent: {
      create: async ({ data }: { data: { assetId: string; outcome: string; ipHash: string } }) => {
        const row = { id: nextId("scan"), ts: new Date(), ...data };
        scanEvents.push(row);
        return row;
      },
    },
  };

  const prisma = {
    ...txClient,
    $transaction: async <T>(fn: (tx: typeof txClient) => Promise<T>) => fn(txClient),
  } as unknown as PrismaClient;

  return { prisma, handovers, transferSessions, scanEvents };
}

describe("QR short-link resolver GET /s/:assetId", () => {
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

  it("resolves all 8 handover/transfer states + unknown asset with zero query secrets, logs ScanEvent, and emits scanned SSE", async () => {
    const { prisma, handovers, scanEvents } = createResolverStub();
    const eventBus = new HandoverEventBus();
    const sseEvents: HandoverEventPayload[] = [];
    eventBus.onOperator((ev) => sseEvents.push(ev));

    const app = await buildApp({
      env,
      prisma,
      eventBus,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    apps.push(app);

    await createOperatorUser(prisma, {
      email: "resolver@hkbk.edu.in",
      name: "Resolver Op",
      password: "Password!2026",
    });
    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "resolver@hkbk.edu.in", password: "Password!2026" },
    });
    const cookie = login.headers["set-cookie"]!.toString().split(";")[0];
    const csrf = login.json().csrfToken as string;

    // 1. Unknown asset ID -> neutral not-found page (zero query secrets, logs NOT_FOUND)
    const unknownRes = await app.inject({ method: "GET", url: "/s/SIM-9999" });
    expect(unknownRes.statusCode).toBe(302);
    expect(unknownRes.headers.location).toBe(
      "https://simdesk.hkbk.edu/employee-arrival/index.html?state=not-found",
    );
    expect(unknownRes.headers["cache-control"]).toBe("no-store");

    // 2. Asset with NO open handover -> friendly ?a=SIM-0420&state=none
    const noneRes = await app.inject({ method: "GET", url: "/s/SIM-0420" });
    expect(noneRes.statusCode).toBe(302);
    expect(noneRes.headers.location).toBe(
      "https://simdesk.hkbk.edu/employee-arrival/index.html?a=SIM-0420&state=none",
    );

    // 3. Open ISSUE handover -> 302 to employee-arrival?a=SIM-0421 (NO token/code), transitions WAITING->SCANNED + SSE
    const openIssue = await app.inject({
      method: "POST",
      url: "/handovers",
      headers: { cookie, "x-csrf-token": csrf },
      payload: { assetId: "SIM-0421", kind: "ISSUE" },
    });
    expect(openIssue.statusCode).toBe(201);
    const issueCode = openIssue.json().code as string;

    const scanIssue = await app.inject({ method: "GET", url: "/s/SIM-0421" });
    expect(scanIssue.statusCode).toBe(302);
    expect(scanIssue.headers.location).toBe(
      "https://simdesk.hkbk.edu/employee-arrival/index.html?a=SIM-0421",
    );
    expect(sseEvents.some((e) => e.event === "handover.scanned" && e.assetId === "SIM-0421")).toBe(
      true,
    );

    // Verify 6-digit code sets 15-min httpOnly SameSite=Lax cookie + works on /public/handovers/session
    const verifyOk = await app.inject({
      method: "POST",
      url: "/public/handovers/verify",
      payload: { assetId: "SIM-0421", code: issueCode },
    });
    expect(verifyOk.statusCode).toBe(200);
    const setCookieHeader = verifyOk.headers["set-cookie"]!.toString();
    expect(setCookieHeader).toContain("simdesk_handover=");
    expect(setCookieHeader).toContain("HttpOnly");
    expect(setCookieHeader).toContain("SameSite=Lax");
    expect(setCookieHeader).toContain("Max-Age=900");
    const handoverCookie = setCookieHeader.split(";")[0];

    const sessionDetails = await app.inject({
      method: "GET",
      url: "/public/handovers/session",
      headers: { cookie: handoverCookie },
    });
    expect(sessionDetails.statusCode).toBe(200);
    expect(sessionDetails.json().assetId).toBe("SIM-0421");

    // Cookie-free fallback via URL token also succeeds for in-app browsers blocking cookies
    const tokenFallbackDetails = await app.inject({
      method: "GET",
      url: `/public/handovers/${verifyOk.json().token}`,
    });
    expect(tokenFallbackDetails.statusCode).toBe(200);

    // Submit via cookie session -> Completed scan state
    const sessionSubmit = await app.inject({
      method: "POST",
      url: "/public/handovers/session/submit",
      headers: { cookie: handoverCookie },
      payload: {
        name: "Asha Rao",
        employeeId: "HKBK-EMP-1001",
        department: "Degree",
        mobile: "9845001122",
      },
    });
    expect(sessionSubmit.statusCode).toBe(200);

    // 4. Completed handover (FILLED) -> ?a=SIM-0421&state=completed
    const scanCompleted = await app.inject({ method: "GET", url: "/s/SIM-0421" });
    expect(scanCompleted.statusCode).toBe(302);
    expect(scanCompleted.headers.location).toBe(
      "https://simdesk.hkbk.edu/employee-arrival/index.html?a=SIM-0421&state=completed",
    );

    // 5. Locked handover -> 3 wrong codes lock it -> ?a=SIM-0421&state=locked
    const openForLock = await app.inject({
      method: "POST",
      url: "/handovers",
      headers: { cookie, "x-csrf-token": csrf },
      payload: { assetId: "SIM-0421", kind: "ISSUE" },
    });
    expect(openForLock.statusCode).toBe(201);
    for (let i = 0; i < 3; i++) {
      await app.inject({
        method: "POST",
        url: "/public/handovers/verify",
        payload: { assetId: "SIM-0421", code: "000000" },
      });
    }
    const scanLocked = await app.inject({ method: "GET", url: "/s/SIM-0421" });
    expect(scanLocked.statusCode).toBe(302);
    expect(scanLocked.headers.location).toBe(
      "https://simdesk.hkbk.edu/employee-arrival/index.html?a=SIM-0421&state=locked",
    );

    // 6. Expired handover -> ?a=SIM-0421&state=expired
    const openForExpiry = await app.inject({
      method: "POST",
      url: "/handovers",
      headers: { cookie, "x-csrf-token": csrf },
      payload: { assetId: "SIM-0421", kind: "ISSUE" },
    });
    const expRow = handovers.find((h) => h.token === openForExpiry.json().token)!;
    expRow.expiresAt = new Date(Date.now() - 5_000);
    const scanExpired = await app.inject({ method: "GET", url: "/s/SIM-0421" });
    expect(scanExpired.statusCode).toBe(302);
    expect(scanExpired.headers.location).toBe(
      "https://simdesk.hkbk.edu/employee-arrival/index.html?a=SIM-0421&state=expired",
    );

    // 7. Open RETURN handover -> employee-return-transfer?a=SIM-0419&flow=return
    const openReturn = await app.inject({
      method: "POST",
      url: "/handovers",
      headers: { cookie, "x-csrf-token": csrf },
      payload: { assetId: "SIM-0419", kind: "RETURN" },
    });
    expect(openReturn.statusCode).toBe(201);
    const scanReturn = await app.inject({ method: "GET", url: "/s/SIM-0419" });
    expect(scanReturn.statusCode).toBe(302);
    expect(scanReturn.headers.location).toBe(
      "https://simdesk.hkbk.edu/employee-return-transfer/index.html?a=SIM-0419&flow=return",
    );

    // 8 & 9. Transfer session: RELEASE_PENDING then RECEIVE_PENDING
    const openTransfer = await app.inject({
      method: "POST",
      url: "/transfers",
      headers: { cookie, "x-csrf-token": csrf },
      payload: { assetId: "SIM-0419" },
    });
    expect(openTransfer.statusCode).toBe(201);
    const releaseCode = openTransfer.json().release.code as string;

    const scanRelease = await app.inject({ method: "GET", url: "/s/SIM-0419" });
    expect(scanRelease.statusCode).toBe(302);
    expect(scanRelease.headers.location).toBe(
      "https://simdesk.hkbk.edu/employee-return-transfer/index.html?a=SIM-0419&flow=transfer-release",
    );

    // Verify by assetId picks releaseHandover first while RELEASE_PENDING
    const verifyRelease = await app.inject({
      method: "POST",
      url: "/public/handovers/verify",
      payload: { assetId: "SIM-0419", code: releaseCode },
    });
    expect(verifyRelease.statusCode).toBe(200);
    expect(verifyRelease.json().transferRole).toBe("release");

    const submitRelease = await app.inject({
      method: "POST",
      url: `/public/handovers/${verifyRelease.json().token}/submit`,
      payload: { confirmRelease: true },
    });
    expect(submitRelease.statusCode).toBe(200);

    const scanReceive = await app.inject({ method: "GET", url: "/s/SIM-0419" });
    expect(scanReceive.statusCode).toBe(302);
    expect(scanReceive.headers.location).toBe(
      "https://simdesk.hkbk.edu/employee-arrival/index.html?a=SIM-0419&flow=transfer-receive",
    );

    // Verify ScanEvent entries recorded hashed IPs (never raw IP)
    expect(scanEvents.length).toBe(9);
    expect(scanEvents.every((s) => /^[a-f0-9]{64}$/.test(s.ipHash))).toBe(true);
    expect(scanEvents.map((s) => s.outcome)).toEqual([
      "NOT_FOUND",
      "NO_OPEN_HANDOVER",
      "ISSUE_OPEN",
      "COMPLETED",
      "LOCKED",
      "EXPIRED",
      "RETURN_OPEN",
      "TRANSFER_RELEASE",
      "TRANSFER_RECEIVE",
    ]);
  });

  it("enforces per-asset and per-IP rate limits on GET /s/:assetId", async () => {
    const { prisma } = createResolverStub();
    const fast = Fastify();
    await fast.register(cookie);
    await fast.register(rateLimit, { global: false });
    await registerQrResolverRoutes(fast, {
      prisma,
      env,
      eventBus: new HandoverEventBus(),
      assetRateLimitMax: 2,
    });
    apps.push(fast);

    const hit1 = await fast.inject({ method: "GET", url: "/s/SIM-0420" });
    const hit2 = await fast.inject({ method: "GET", url: "/s/SIM-0420" });
    const hit3 = await fast.inject({ method: "GET", url: "/s/SIM-0420" });
    expect(hit1.statusCode).toBe(302);
    expect(hit2.statusCode).toBe(302);
    expect(hit3.statusCode).toBe(429);
  });
});
