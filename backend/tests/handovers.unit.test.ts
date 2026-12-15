import {
  AssetStatus,
  AssetType,
  HandoverKind,
  HandoverState,
  type PrismaClient,
} from "@prisma/client";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { HandoverEventBus } from "../src/lib/events.js";
import { createOperatorUser } from "../src/scripts/user-create.js";

function createHandoverTestStub() {
  let idSeq = 1;
  const nextId = (p: string) => `${p}-${idSeq++}`;

  const operators: Array<{
    id: string;
    email: string;
    name: string;
    passwordHash: string;
    createdAt: Date;
    updatedAt: Date;
  }> = [];
  const sessions: Array<{
    id: string;
    tokenHash: string;
    csrfToken: string;
    operatorId: string;
    expiresAt: Date;
    revokedAt: Date | null;
    createdAt: Date;
  }> = [];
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
      department: "B.Tech",
      departmentId: null,
      holderId: null,
      holder: null,
      issuedAt: null,
      dueDate: null,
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
      departmentId: null,
      holderId: "P1",
      holder: {
        id: "P1",
        name: "Principal",
        employeeId: "HKBK-EMP-00112",
        department: "Degree",
        designation: "Principal",
        mobile: "9900814738",
      },
      issuedAt: new Date("2026-10-01T09:00:00Z"),
      dueDate: new Date("2026-12-30T09:00:00Z"),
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
  const activityLogs: Array<Record<string, unknown>> = [];

  const stub = {
    operator: {
      findUnique: async ({ where }: { where: { email?: string; id?: string } }) =>
        operators.find((o) => (where.email ? o.email === where.email : o.id === where.id)) ?? null,
      create: async ({ data }: { data: { email: string; name: string; passwordHash: string } }) => {
        const op = { id: nextId("op"), ...data, createdAt: new Date(), updatedAt: new Date() };
        operators.push(op);
        return op;
      },
    },
    operatorSession: {
      create: async ({
        data,
      }: {
        data: { tokenHash: string; csrfToken: string; operatorId: string; expiresAt: Date };
      }) => {
        const s = { id: nextId("sess"), ...data, revokedAt: null, createdAt: new Date() };
        sessions.push(s);
        return s;
      },
      findUnique: async ({ where }: { where: { tokenHash: string } }) => {
        const s = sessions.find((x) => x.tokenHash === where.tokenHash);
        if (!s) return null;
        return { ...s, operator: operators.find((o) => o.id === s.operatorId)! };
      },
    },
    asset: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        assets.find((a) => a.id === where.id) ?? null,
    },
    handoverBatch: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: nextId("batch"), ...data };
        batches.push(row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const b = batches.find((x) => x.id === where.id)!;
        Object.assign(b, data);
        return b;
      },
    },
    handoverItem: {
      updateMany: async () => ({ count: 1 }),
    },
    handover: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: nextId("h"),
          token: data.token as string,
          assetId: data.assetId as string,
          kind: data.kind as HandoverKind,
          codeHash: data.codeHash as string,
          state: data.state as HandoverState,
          attempts: 0,
          createdAt: (data.createdAt as Date) ?? new Date(),
          expiresAt: data.expiresAt as Date,
          submittedAt: null,
          submittedName: null,
          submittedEmployeeId: null,
          submittedDepartment: null,
          submittedDesignation: null,
          submittedMobile: null,
          rejectReason: null,
          approvedBy: null,
          batchId: (data.batchId as string | null) ?? null,
        };
        handovers.push(row);
        return row;
      },
      findUnique: async ({ where }: { where: { id?: string; token?: string } }) => {
        const h = handovers.find((x) => (where.id ? x.id === where.id : x.token === where.token));
        if (!h) return null;
        return {
          ...h,
          asset: assets.find((a) => a.id === h.assetId)!,
          releaseForTransfer: null,
          receiveForTransfer: null,
        };
      },
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        const h = handovers.find((x) => x.id === where.id);
        if (!h) throw new Error("Not found");
        return h;
      },
      findFirst: async ({
        where,
      }: {
        where: { OR?: Array<{ id?: string; token?: string }>; token?: string; assetId?: string };
      }) => {
        const h = handovers.find((x) => {
          if (where.OR) {
            return where.OR.some((c) => x.id === c.id || x.token === c.token);
          }
          if (where.token) return x.token === where.token;
          if (where.assetId) return x.assetId === where.assetId;
          return false;
        });
        return h ?? null;
      },
      findMany: async ({
        where,
      }: {
        where?: { state?: { in?: HandoverState[] }; expiresAt?: { gt?: Date; lte?: Date } };
      } = {}) => {
        return handovers
          .filter((h) => {
            if (where?.state?.in && !where.state.in.includes(h.state)) return false;
            if (where?.expiresAt?.gt && h.expiresAt <= where.expiresAt.gt) return false;
            if (where?.expiresAt?.lte && h.expiresAt > where.expiresAt.lte) return false;
            return true;
          })
          .map((h) => ({ ...h, asset: assets.find((a) => a.id === h.assetId)! }));
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const h = handovers.find((x) => x.id === where.id)!;
        Object.assign(h, data);
        return h;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: {
          id?: string;
          assetId?: string;
          state?: { in: HandoverState[] } | HandoverState;
        };
        data: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const h of handovers) {
          if (where.id && h.id !== where.id) continue;
          if (where.assetId && h.assetId !== where.assetId) continue;
          if (where.state) {
            const allowed = typeof where.state === "string" ? [where.state] : where.state.in;
            if (!allowed.includes(h.state)) continue;
          }
          Object.assign(h, data);
          count++;
        }
        return { count };
      },
    },
    activityLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: nextId("log"), ts: new Date(), ...data };
        activityLogs.push(row);
        return row;
      },
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(stub),
  };

  return {
    prisma: stub as unknown as PrismaClient,
    state: { handovers, activityLogs },
  };
}

describe("handover eligibility, public fetch, reject, and live SSE", () => {
  const appsToClose: Array<{ close: () => Promise<void> }> = [];
  const env = parseEnv({
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://simdesk@localhost:5432/simdesk",
    CORS_ORIGIN: "http://localhost:8443",
    HANDOVER_TTL_MINUTES: "10",
    DEFAULT_DUE_DAYS: "30",
  });

  afterEach(async () => {
    while (appsToClose.length > 0) {
      const app = appsToClose.pop();
      if (app) await app.close();
    }
  });

  it("enforces Issue=AVAILABLE and Return=ISSUED, closes prior open handovers, masks public details, and supports reject", async () => {
    const { prisma, state } = createHandoverTestStub();
    await createOperatorUser(prisma, {
      email: "h@hkbk.edu.in",
      name: "Operator desk",
      password: "StrongPassword123!",
    });

    const app = await buildApp({
      env,
      prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    appsToClose.push(app);

    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "h@hkbk.edu.in", password: "StrongPassword123!" },
    });
    const cookie = (login.headers["set-cookie"] as string).split(";")[0]!;
    const { csrfToken } = login.json() as { csrfToken: string };

    // Cannot open ISSUE on ISSUED SIM-0419
    const badIssue = await app.inject({
      method: "POST",
      url: "/handovers",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: { assetId: "SIM-0419", kind: "ISSUE" },
    });
    expect(badIssue.statusCode).toBe(409);

    // Cannot open RETURN on AVAILABLE SIM-0421
    const badReturn = await app.inject({
      method: "POST",
      url: "/handovers",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: { assetId: "SIM-0421", kind: "RETURN" },
    });
    expect(badReturn.statusCode).toBe(409);

    // Open first ISSUE handover on SIM-0421
    const h1 = await app.inject({
      method: "POST",
      url: "/handovers",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: { assetId: "SIM-0421", kind: "ISSUE" },
    });
    expect(h1.statusCode).toBe(201);
    const body1 = h1.json();
    expect(body1.code).toMatch(/^\d{6}$/);
    expect(Buffer.from(body1.token, "base64url").byteLength).toBe(16);

    // Opening a second handover closes the first
    const h2 = await app.inject({
      method: "POST",
      url: "/handovers",
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: { assetId: "SIM-0421", kind: "ISSUE" },
    });
    expect(h2.statusCode).toBe(201);
    expect(state.handovers[0]!.state).toBe(HandoverState.CLOSED);
    expect(state.handovers[1]!.state).toBe(HandoverState.WAITING);

    // GET /handovers?open=true returns only the open handover without codeHash
    const waiting = await app.inject({
      method: "GET",
      url: "/handovers?open=true",
      headers: { cookie },
    });
    expect(waiting.statusCode).toBe(200);
    expect(waiting.json().handovers).toHaveLength(1);
    expect(waiting.json().handovers[0].token).toBe(h2.json().token);
    expect(JSON.stringify(waiting.json())).not.toContain(state.handovers[1]!.codeHash);

    // Public GET masks item details and never exposes codeHash
    const pub = await app.inject({
      method: "GET",
      url: `/public/handovers/${h2.json().token}`,
    });
    expect(pub.statusCode).toBe(200);
    expect(pub.json().asset.number).toBe("98450 ••• 201");
    expect(pub.json().codeHash).toBeUndefined();

    // Reject requires reason and writes ActivityLog
    const rej = await app.inject({
      method: "POST",
      url: `/handovers/${h2.json().handover.id}/reject`,
      headers: { cookie, "x-csrf-token": csrfToken },
      payload: { reason: "Incorrect department" },
    });
    expect(rej.statusCode).toBe(200);
    expect(rej.json().handover.state).toBe(HandoverState.REJECTED);
    expect(state.activityLogs.some((l) => l.action === "Handover rejected")).toBe(true);
  });

  it("streams live SSE events to operator /events and employee /public/handovers/:token/events", async () => {
    const { prisma } = createHandoverTestStub();
    const eventBus = new HandoverEventBus();
    await createOperatorUser(prisma, {
      email: "sse@hkbk.edu.in",
      name: "SSE Operator",
      password: "StrongPassword123!",
    });

    const app = await buildApp({
      env,
      prisma,
      eventBus,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    appsToClose.push(app);

    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    const loginRes = await fetch(`${address}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "sse@hkbk.edu.in", password: "StrongPassword123!" }),
    });
    const rawSetCookie = loginRes.headers.get("set-cookie")!;
    const cookie = rawSetCookie.split(";")[0]!;
    const { csrfToken } = (await loginRes.json()) as { csrfToken: string };

    // Connect operator SSE stream
    const opAbort = new AbortController();
    const opSse = await fetch(`${address}/events`, {
      headers: { cookie },
      signal: opAbort.signal,
    });
    expect(opSse.status).toBe(200);
    const opReader = opSse.body!.getReader();
    const decoder = new TextDecoder();
    const firstOpChunk = await opReader.read();
    expect(decoder.decode(firstOpChunk.value)).toContain("event: connected");

    // Open handover while SSE is connected -> operator receives handover.opened
    const openRes = await fetch(`${address}/handovers`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie,
        "x-csrf-token": csrfToken,
      },
      body: JSON.stringify({ assetId: "SIM-0421", kind: "ISSUE" }),
    });
    const { token, code } = (await openRes.json()) as { token: string; code: string };

    const opEventChunk = await opReader.read();
    expect(decoder.decode(opEventChunk.value)).toContain("event: handover.opened");

    // Connect employee SSE stream for this token
    const empAbort = new AbortController();
    const empSse = await fetch(`${address}/public/handovers/${token}/events`, {
      signal: empAbort.signal,
    });
    expect(empSse.status).toBe(200);
    const empReader = empSse.body!.getReader();
    const empInit = await empReader.read();
    expect(decoder.decode(empInit.value)).toContain("event: state");

    // Verify code -> both operator and employee receive handover.scanned
    const verifyRes = await fetch(`${address}/public/handovers/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assetId: "SIM-0421", code }),
    });
    expect(verifyRes.status).toBe(200);

    const empScanChunk = await empReader.read();
    expect(decoder.decode(empScanChunk.value)).toContain("event: handover.scanned");

    opAbort.abort();
    empAbort.abort();
  });
});
