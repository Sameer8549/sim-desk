import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { checkDatabaseHealth } from "../src/db/prisma.js";
import { seedDatabase } from "../src/db/seed.js";
import { CSRF_HEADER_NAME } from "../src/lib/session-guard.js";
import { createOperatorUser } from "../src/scripts/user-create.js";

const runLive = process.env.LIVE_DB_TEST === "true";

describe.skipIf(!runLive)("PostgreSQL telecom adapter persistence & audit log", () => {
  const prisma = new PrismaClient();
  const env = parseEnv({
    NODE_ENV: "test",
    DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://simdesk@localhost:5432/simdesk",
    CORS_ORIGIN: "http://localhost:8443",
    TELECOM_PROVIDER: "manual",
  });

  let app: Awaited<ReturnType<typeof buildApp>>;
  let cookieHeader = "";
  let csrfToken = "";

  beforeAll(async () => {
    await seedDatabase(prisma);
    const email = `telecom.live.${Date.now()}@hkbk.edu.in`;
    const pass = randomUUID();
    await createOperatorUser(prisma, {
      email,
      name: "Live Telecom Operator",
      password: pass,
    });

    app = await buildApp({
      env,
      prisma,
      checkDb: () => checkDatabaseHealth(prisma),
      logger: false,
    });

    const loginRes = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email, password: pass },
    });
    expect(loginRes.statusCode).toBe(200);
    const body = loginRes.json() as { csrfToken: string };
    csrfToken = body.csrfToken;
    const setCookie = loginRes.headers["set-cookie"];
    cookieHeader = Array.isArray(setCookie)
      ? setCookie[0].split(";")[0]
      : String(setCookie).split(";")[0];
  });

  afterAll(async () => {
    if (app) await app.close();
    await prisma.$disconnect();
  });

  it("persists TelecomRequest and ActivityLog entries for confirmed ManualProvider block/suspend", async () => {
    const sim = await prisma.asset.findFirst({
      where: { type: "SIM", iccid: { not: null } },
      select: { id: true },
    });
    expect(sim).not.toBeNull();

    const blockRes = await app.inject({
      method: "POST",
      url: `/assets/${sim!.id}/block`,
      headers: {
        cookie: cookieHeader,
        [CSRF_HEADER_NAME]: csrfToken,
      },
      payload: {
        reason: "PostgreSQL live verification of confirmed manual block",
        confirm: true,
      },
    });
    expect(blockRes.statusCode).toBe(200);
    const req = blockRes.json().request as { id: string; reference: string };

    const saved = await prisma.telecomRequest.findUnique({ where: { id: req.id } });
    expect(saved).not.toBeNull();
    expect(saved!.action).toBe("BLOCK");
    expect(saved!.reference).toBe(req.reference);

    const logEntry = await prisma.activityLog.findFirst({
      where: { assetId: sim!.id, action: "Telecom block drafted" },
      orderBy: { ts: "desc" },
    });
    expect(logEntry).not.toBeNull();
    expect(logEntry!.details).toContain(req.reference);
  });
});
