import { HandoverKind, HandoverState, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { checkDatabaseHealth } from "../src/db/prisma.js";
import { seedDatabase } from "../src/db/seed.js";
import { generate128BitToken, hashHandoverCode } from "../src/lib/crypto.js";
import { createOperatorUser } from "../src/scripts/user-create.js";

const runLive = process.env.LIVE_DB_TEST === "true";

describe.skipIf(!runLive)("PostgreSQL auth, lockout, masking, and reveal integration", () => {
  const prisma = new PrismaClient();
  const env = parseEnv({
    NODE_ENV: "test",
    DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://simdesk@localhost:5432/simdesk",
    CORS_ORIGIN: "http://localhost:8443",
    LOGIN_RATE_LIMIT_MAX: "5",
    LOGIN_RATE_LIMIT_WINDOW_MS: "60000",
  });

  beforeAll(async () => {
    await seedDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("authenticates CLI-created operator, enforces masking, and logs reveal to ActivityLog", async () => {
    const uniqueEmail = `op-${Date.now()}@hkbk.edu.in`;
    const op = await createOperatorUser(prisma, {
      email: uniqueEmail,
      name: "Integration Operator",
      password: "OperatorPass123!",
    });
    expect(op.email).toBe(uniqueEmail);

    const app = await buildApp({
      env,
      prisma,
      checkDb: () => checkDatabaseHealth(prisma),
    });

    try {
      const login = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: uniqueEmail, password: "OperatorPass123!" },
      });
      expect(login.statusCode).toBe(200);
      const cookie = (login.headers["set-cookie"] as string).split(";")[0]!;
      const { csrfToken } = login.json() as { csrfToken: string };

      const getAsset = await app.inject({
        method: "GET",
        url: "/assets/SIM-0419",
        headers: { cookie },
      });
      expect(getAsset.statusCode).toBe(200);
      expect(getAsset.json().asset.number).toBe("99008 ••• 738");
      expect(getAsset.json().asset.iccid).toBe("899110••••••••••0419");

      const reveal = await app.inject({
        method: "POST",
        url: "/assets/SIM-0419/reveal",
        headers: { cookie, "x-csrf-token": csrfToken },
        payload: {},
      });
      expect(reveal.statusCode).toBe(200);
      expect(reveal.json().value).toBe("9900814738");

      const logRow = await prisma.activityLog.findFirst({
        where: { action: "Number revealed", assetId: "SIM-0419", actor: "Integration Operator" },
        orderBy: { ts: "desc" },
      });
      expect(logRow).not.toBeNull();
    } finally {
      await app.close();
    }
  });

  it("persists 3-attempt handover LOCKED state in PostgreSQL", async () => {
    const token = generate128BitToken();
    const handover = await prisma.handover.create({
      data: {
        token,
        assetId: "SIM-0421",
        kind: HandoverKind.ISSUE,
        codeHash: hashHandoverCode("918273"),
        state: HandoverState.WAITING,
        expiresAt: new Date(Date.now() + 600_000),
      },
    });

    const app = await buildApp({
      env,
      prisma,
      checkDb: () => checkDatabaseHealth(prisma),
    });

    try {
      for (const badCode of ["000001", "000002"]) {
        const res = await app.inject({
          method: "POST",
          url: "/handovers/verify-code",
          payload: { token: handover.token, code: badCode },
        });
        expect(res.statusCode).toBe(400);
      }

      const lockRes = await app.inject({
        method: "POST",
        url: "/handovers/verify-code",
        payload: { token: handover.token, code: "000003" },
      });
      expect(lockRes.statusCode).toBe(423);

      const persisted = await prisma.handover.findUnique({ where: { id: handover.id } });
      expect(persisted?.attempts).toBe(3);
      expect(persisted?.state).toBe(HandoverState.LOCKED);
    } finally {
      await app.close();
    }
  });
});
