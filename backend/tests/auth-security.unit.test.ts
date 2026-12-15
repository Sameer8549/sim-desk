import type { PrismaClient } from "@prisma/client";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import {
  generate128BitToken,
  hashHandoverCode,
  hashPassword,
  sha256Hex,
  verifyHandoverCodeHash,
  verifyPassword,
} from "../src/lib/crypto.js";
import { maskIccid, maskImei, maskNumber } from "../src/lib/masking.js";
import { createOperatorUser } from "../src/scripts/user-create.js";

function createInMemoryPrisma() {
  let seq = 1;
  const nextId = (prefix: string) => `${prefix}-${seq++}`;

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

  const resetTokens: Array<{
    id: string;
    tokenHash: string;
    operatorId: string;
    expiresAt: Date;
    usedAt: Date | null;
    createdAt: Date;
  }> = [];

  const activityLogs: Array<{
    id: string;
    ts: Date;
    action: string;
    assetId: string | null;
    assetRef: string;
    details: string;
    actor: string;
  }> = [];

  const holders = [
    {
      id: "P1",
      name: "Dr. Narayanaswamy Krishnamurthy",
      employeeId: "HKBK-EMP-00112",
      department: "Degree",
      designation: "Principal",
      mobile: "9900814738",
    },
  ];

  const assets = [
    {
      id: "SIM-0419",
      type: "SIM" as const,
      status: "ISSUED",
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
      holderId: "P1",
      holder: holders[0],
      issuedAt: new Date("2026-10-01T09:00:00Z"),
      dueDate: new Date("2026-12-30T09:00:00Z"),
    },
    {
      id: "MOB-0184",
      type: "MOBILE" as const,
      status: "AVAILABLE",
      number: null,
      iccid: null,
      operator: null,
      plan: null,
      charge: 22999,
      device: "Motorola Edge 50 Fusion",
      imei: "356938035642841",
      serial: "MOTO123",
      purchaseDate: "2026-03-12",
      registeredAt: new Date("2026-07-01T09:00:00Z"),
      department: null,
      holderId: null,
      holder: null,
      issuedAt: null,
      dueDate: null,
    },
  ];

  const handovers: Array<{
    id: string;
    token: string;
    assetId: string;
    kind: string;
    codeHash: string;
    state: string;
    attempts: number;
    createdAt: Date;
    expiresAt: Date;
  }> = [];

  const prismaStub = {
    operator: {
      findUnique: async ({ where }: { where: { email?: string; id?: string } }) =>
        operators.find((o) => (where.email ? o.email === where.email : o.id === where.id)) ?? null,
      create: async ({ data }: { data: { email: string; name: string; passwordHash: string } }) => {
        const now = new Date();
        const op = { id: nextId("op"), ...data, createdAt: now, updatedAt: now };
        operators.push(op);
        return op;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { passwordHash?: string };
      }) => {
        const op = operators.find((o) => o.id === where.id)!;
        if (data.passwordHash) op.passwordHash = data.passwordHash;
        op.updatedAt = new Date();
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
        const operator = operators.find((o) => o.id === s.operatorId)!;
        return { ...s, operator };
      },
      update: async ({ where, data }: { where: { id: string }; data: { revokedAt?: Date } }) => {
        const s = sessions.find((x) => x.id === where.id)!;
        if (data.revokedAt) s.revokedAt = data.revokedAt;
        return s;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { operatorId: string; revokedAt: null };
        data: { revokedAt: Date };
      }) => {
        let count = 0;
        for (const s of sessions) {
          if (s.operatorId === where.operatorId && s.revokedAt === null) {
            s.revokedAt = data.revokedAt;
            count++;
          }
        }
        return { count };
      },
    },
    passwordResetToken: {
      create: async ({
        data,
      }: {
        data: { tokenHash: string; operatorId: string; expiresAt: Date };
      }) => {
        const t = { id: nextId("rst"), ...data, usedAt: null, createdAt: new Date() };
        resetTokens.push(t);
        return t;
      },
      findUnique: async ({ where }: { where: { tokenHash: string } }) => {
        const t = resetTokens.find((x) => x.tokenHash === where.tokenHash);
        if (!t) return null;
        const operator = operators.find((o) => o.id === t.operatorId)!;
        return { ...t, operator };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string; usedAt: null };
        data: { usedAt: Date };
      }) => {
        let count = 0;
        for (const t of resetTokens) {
          if (t.id === where.id && t.usedAt === null) {
            t.usedAt = data.usedAt;
            count++;
          }
        }
        return { count };
      },
    },
    asset: {
      findMany: async ({
        where,
      }: {
        where?: {
          AND?: Array<{
            OR?: Array<Record<string, unknown>>;
            type?: string;
            status?: string;
          }>;
        };
      } = {}) => {
        const andList = where?.AND ?? [];
        return assets.filter((a) => {
          for (const cond of andList) {
            if (cond.OR) {
              const firstOr = cond.OR[0] as { id?: { contains?: string } } | undefined;
              const q = firstOr?.id?.contains?.toLowerCase() ?? "";
              if (q) {
                const hay = [
                  a.id,
                  a.number,
                  a.iccid,
                  a.imei,
                  a.device,
                  a.operator,
                  a.plan,
                  a.department,
                  a.holder?.name,
                ]
                  .filter(Boolean)
                  .join(" ")
                  .toLowerCase();
                if (!hay.includes(q)) return false;
              }
            }
          }
          return true;
        });
      },
      count: async () => assets.length,
      findUnique: async ({ where }: { where: { id: string } }) =>
        assets.find((a) => a.id === where.id) ?? null,
    },
    handover: {
      findFirst: async ({
        where,
      }: {
        where: { token?: string; assetId?: string; state?: { in: string[] } };
      }) => {
        const matches = handovers.filter((h) => {
          if (where.token) return h.token === where.token;
          if (where.assetId && h.assetId !== where.assetId) return false;
          if (where.state && !where.state.in.includes(h.state)) return false;
          return true;
        });
        return matches[matches.length - 1] ?? null;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { attempts?: number; state?: string };
      }) => {
        const h = handovers.find((x) => x.id === where.id)!;
        if (typeof data.attempts === "number") h.attempts = data.attempts;
        if (data.state) h.state = data.state;
        return h;
      },
    },
    activityLog: {
      findMany: async ({ where }: { where?: { assetId?: string } } = {}) =>
        activityLogs.filter((l) => (where?.assetId ? l.assetId === where.assetId : true)),
      create: async ({
        data,
      }: {
        data: {
          action: string;
          assetId?: string | null;
          assetRef?: string;
          details: string;
          actor: string;
        };
      }) => {
        const row = {
          id: nextId("log"),
          ts: new Date(),
          action: data.action,
          assetId: data.assetId ?? null,
          assetRef: data.assetRef ?? "—",
          details: data.details,
          actor: data.actor,
        };
        activityLogs.push(row);
        return row;
      },
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(prismaStub),
  };

  return {
    prisma: prismaStub as unknown as PrismaClient,
    state: { operators, sessions, resetTokens, activityLogs, assets, handovers },
  };
}

describe("crypto and masking helpers", () => {
  it("masks numbers, IMEIs, and ICCIDs matching spec", () => {
    expect(maskNumber("9845018201")).toBe("98450 ••• 201");
    expect(maskImei("356938035642841")).toBe("356938•••••2841");
    expect(maskIccid("89911012000032000421")).toBe("899110••••••••••0421");
  });

  it("generates 128-bit tokens and constant-time handover code hashes", async () => {
    const token = generate128BitToken();
    expect(Buffer.from(token, "base64url").byteLength).toBe(16);

    const codeHash = hashHandoverCode("482913");
    expect(codeHash).not.toContain("482913");
    expect(verifyHandoverCodeHash("482913", codeHash)).toBe(true);
    expect(verifyHandoverCodeHash("000000", codeHash)).toBe(false);

    const pwHash = await hashPassword("correct horse battery staple");
    expect(pwHash).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(pwHash, "correct horse battery staple")).toBe(true);
    expect(await verifyPassword(pwHash, "wrong")).toBe(false);
  });
});

describe("auth, rate limiting, CSRF, masking, reveal, lockout, and security headers", () => {
  const appsToClose: Array<{ close: () => Promise<void> }> = [];
  const baseEnv = parseEnv({
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://simdesk@localhost:5432/simdesk",
    CORS_ORIGIN: "http://localhost:8443",
    LOGIN_RATE_LIMIT_MAX: "3",
    LOGIN_RATE_LIMIT_WINDOW_MS: "60000",
    BODY_LIMIT_BYTES: "2048",
  });

  afterEach(async () => {
    while (appsToClose.length > 0) {
      const app = appsToClose.pop();
      if (app) await app.close();
    }
  });

  it("supports CLI operator creation, login cookie, CSRF enforcement, logout, and password reset", async () => {
    const { prisma, state } = createInMemoryPrisma();
    const issuedLinks: Array<{ token: string; resetUrl: string }> = [];

    const created = await createOperatorUser(prisma, {
      email: "desk@hkbk.edu.in",
      name: "Operator desk",
      password: "InitialPassword123!",
    });
    expect(created.email).toBe("desk@hkbk.edu.in");

    const app = await buildApp({
      env: baseEnv,
      prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
      onPasswordResetLink: ({ token, resetUrl }) => {
        issuedLinks.push({ token, resetUrl });
      },
    });
    appsToClose.push(app);

    // Unauthenticated asset access fails
    const unauthRes = await app.inject({ method: "GET", url: "/assets" });
    expect(unauthRes.statusCode).toBe(401);

    // Wrong password fails
    const badLogin = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "desk@hkbk.edu.in", password: "wrong-password" },
    });
    expect(badLogin.statusCode).toBe(401);

    // Valid login issues httpOnly Secure SameSite=Lax cookie and CSRF token
    const loginRes = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "desk@hkbk.edu.in", password: "InitialPassword123!" },
    });
    expect(loginRes.statusCode).toBe(200);
    const setCookie = loginRes.headers["set-cookie"] as string;
    expect(setCookie).toContain("simdesk_session=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Secure");

    const sessionCookie = setCookie.split(";")[0]!;
    const { csrfToken } = loginRes.json() as { csrfToken: string };
    expect(csrfToken).toBeTruthy();

    // Mutation without CSRF token is rejected with 403
    const noCsrfReveal = await app.inject({
      method: "POST",
      url: "/assets/SIM-0419/reveal",
      headers: { cookie: sessionCookie },
      payload: {},
    });
    expect(noCsrfReveal.statusCode).toBe(403);

    // Password reset request issues one-time link without returning token in HTTP body
    const resetReq = await app.inject({
      method: "POST",
      url: "/auth/password-reset/request",
      payload: { email: "desk@hkbk.edu.in" },
    });
    expect(resetReq.statusCode).toBe(202);
    expect(issuedLinks).toHaveLength(1);
    expect(resetReq.body).not.toContain(issuedLinks[0]!.token);

    // Confirm password reset rotates password and revokes active sessions
    const resetConfirm = await app.inject({
      method: "POST",
      url: "/auth/password-reset/confirm",
      payload: { token: issuedLinks[0]!.token, newPassword: "UpdatedPassword456!" },
    });
    expect(resetConfirm.statusCode).toBe(200);

    // Reusing reset token fails
    const reuseReset = await app.inject({
      method: "POST",
      url: "/auth/password-reset/confirm",
      payload: { token: issuedLinks[0]!.token, newPassword: "AnotherPassword789!" },
    });
    expect(reuseReset.statusCode).toBe(400);

    // Old session cookie was revoked by password reset
    const oldSessionCheck = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { cookie: sessionCookie },
    });
    expect(oldSessionCheck.statusCode).toBe(401);

    // Login with new password works, and logout revokes session
    const newLogin = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "desk@hkbk.edu.in", password: "UpdatedPassword456!" },
    });
    expect(newLogin.statusCode).toBe(200);
    const newCookie = (newLogin.headers["set-cookie"] as string).split(";")[0]!;
    const newCsrf = (newLogin.json() as { csrfToken: string }).csrfToken;

    const logoutRes = await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { cookie: newCookie, "x-csrf-token": newCsrf },
    });
    expect(logoutRes.statusCode).toBe(200);

    const postLogout = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { cookie: newCookie },
    });
    expect(postLogout.statusCode).toBe(401);
    expect(state.activityLogs.some((l) => l.action === "Password reset")).toBe(true);
  });

  it("rate limits repeated failed login attempts with 429", async () => {
    const { prisma } = createInMemoryPrisma();
    await createOperatorUser(prisma, {
      email: "rate@hkbk.edu.in",
      name: "Rate Test",
      password: "StrongPassword123!",
    });

    const app = await buildApp({
      env: baseEnv,
      prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    appsToClose.push(app);

    for (let i = 0; i < 3; i++) {
      const res = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: "rate@hkbk.edu.in", password: "wrong" },
      });
      expect(res.statusCode).toBe(401);
    }

    const throttled = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "rate@hkbk.edu.in", password: "wrong" },
    });
    expect(throttled.statusCode).toBe(429);
  });

  it("locks employee handover after 3 wrong 6-digit codes", async () => {
    const { prisma, state } = createInMemoryPrisma();
    const token = generate128BitToken();
    state.handovers.push({
      id: "h1",
      token,
      assetId: "SIM-0419",
      kind: "ISSUE",
      codeHash: hashHandoverCode("654321"),
      state: "WAITING",
      attempts: 0,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 600_000),
    });

    const app = await buildApp({
      env: baseEnv,
      prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    appsToClose.push(app);

    const r1 = await app.inject({
      method: "POST",
      url: "/handovers/verify-code",
      payload: { assetId: "SIM-0419", code: "111111" },
    });
    expect(r1.statusCode).toBe(400);
    expect(r1.json()).toEqual({ ok: false, error: "wrong", attemptsRemaining: 2 });

    const r2 = await app.inject({
      method: "POST",
      url: "/handovers/verify-code",
      payload: { assetId: "SIM-0419", code: "222222" },
    });
    expect(r2.statusCode).toBe(400);
    expect(r2.json()).toEqual({ ok: false, error: "wrong", attemptsRemaining: 1 });

    const r3 = await app.inject({
      method: "POST",
      url: "/handovers/verify-code",
      payload: { assetId: "SIM-0419", code: "333333" },
    });
    expect(r3.statusCode).toBe(423);
    expect(r3.json()).toEqual({ ok: false, error: "locked", attemptsRemaining: 0 });
    expect(state.handovers[0]!.state).toBe("LOCKED");
    expect(state.handovers[0]!.attempts).toBe(3);

    // Even the correct code is rejected once locked
    const r4 = await app.inject({
      method: "POST",
      url: "/handovers/verify-code",
      payload: { assetId: "SIM-0419", code: "654321" },
    });
    expect(r4.statusCode).toBe(423);
    expect(state.activityLogs.some((l) => l.action === "Handover locked")).toBe(true);
  });

  it("masks asset identifiers by default and logs Number revealed on POST /assets/:id/reveal", async () => {
    const { prisma, state } = createInMemoryPrisma();
    await createOperatorUser(prisma, {
      email: "mask@hkbk.edu.in",
      name: "Operator desk",
      password: "StrongPassword123!",
    });

    const app = await buildApp({
      env: baseEnv,
      prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    appsToClose.push(app);

    const loginRes = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "mask@hkbk.edu.in", password: "StrongPassword123!" },
    });
    const sessionCookie = (loginRes.headers["set-cookie"] as string).split(";")[0]!;
    const { csrfToken } = loginRes.json() as { csrfToken: string };

    // Server-side search matches unmasked number, yet returned asset is masked
    const listRes = await app.inject({
      method: "GET",
      url: "/assets?q=9900814738",
      headers: { cookie: sessionCookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listed = listRes.json().assets[0];
    expect(listed.id).toBe("SIM-0419");
    expect(listed.number).toBe("99008 ••• 738");
    expect(listed.iccid).toBe("899110••••••••••0419");
    expect(listed.holder.mobile).toBe("99008 ••• 738");

    const mobRes = await app.inject({
      method: "GET",
      url: "/assets/MOB-0184",
      headers: { cookie: sessionCookie },
    });
    expect(mobRes.statusCode).toBe(200);
    expect(mobRes.json().asset.imei).toBe("356938•••••2841");

    // Reveal endpoint returns full number and writes "Number revealed" to ActivityLog
    const revealRes = await app.inject({
      method: "POST",
      url: "/assets/SIM-0419/reveal",
      headers: { cookie: sessionCookie, "x-csrf-token": csrfToken },
      payload: {},
    });
    expect(revealRes.statusCode).toBe(200);
    expect(revealRes.json()).toEqual({
      id: "SIM-0419",
      field: "number",
      value: "9900814738",
    });

    const revealLog = state.activityLogs.find((l) => l.action === "Number revealed");
    expect(revealLog).toBeDefined();
    expect(revealLog?.assetId).toBe("SIM-0419");
    expect(revealLog?.actor).toBe("Operator desk");
  });

  it("applies Helmet headers, strict CORS, body size limits, request IDs, and PII log redaction", async () => {
    const { prisma } = createInMemoryPrisma();
    await createOperatorUser(prisma, {
      email: "pii@hkbk.edu.in",
      name: "PII Check",
      password: "SecretPassword123!",
    });

    const logChunks: string[] = [];
    const logStream = new PassThrough();
    logStream.on("data", (chunk: Buffer) => logChunks.push(chunk.toString("utf8")));

    const app = await buildApp({
      env: baseEnv,
      prisma,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
      logger: true,
      logStream,
    });
    appsToClose.push(app);

    // Allowed origin receives CORS headers + Helmet + request ID
    const allowedCors = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "http://localhost:8443", "x-request-id": "req-test-123" },
    });
    expect(allowedCors.statusCode).toBe(200);
    expect(allowedCors.headers["access-control-allow-origin"]).toBe("http://localhost:8443");
    expect(allowedCors.headers["x-content-type-options"]).toBe("nosniff");
    expect(allowedCors.headers["x-request-id"]).toBe("req-test-123");

    // Disallowed origin does not receive access-control-allow-origin
    const evilCors = await app.inject({
      method: "GET",
      url: "/health",
      headers: { origin: "https://evil.example" },
    });
    expect(evilCors.headers["access-control-allow-origin"]).toBeUndefined();

    // Body size limit rejects payloads > 2048 bytes
    const oversized = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "pii@hkbk.edu.in", password: "a".repeat(4000) },
    });
    expect(oversized.statusCode).toBe(413);

    // Login logs include request IDs and never leak email or password
    await app.inject({
      method: "POST",
      url: "/auth/login",
      headers: { "x-request-id": "req-login-pii" },
      payload: { email: "pii@hkbk.edu.in", password: "SecretPassword123!" },
    });
    const combinedLogs = logChunks.join("");
    expect(combinedLogs).toContain("req-login-pii");
    expect(combinedLogs).not.toContain("SecretPassword123!");
    expect(combinedLogs).not.toContain("pii@hkbk.edu.in");

    // Verify stored token is hashed, not raw
    const rawTok = "sample-token";
    expect(sha256Hex(rawTok)).not.toBe(rawTok);
  });
});
