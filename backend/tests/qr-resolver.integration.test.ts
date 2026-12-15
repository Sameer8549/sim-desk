import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { checkDatabaseHealth } from "../src/db/prisma.js";
import { seedDatabase } from "../src/db/seed.js";

const runLive = process.env.LIVE_DB_TEST === "true";

describe.skipIf(!runLive)("QR resolver & append-only ScanEvent integration", () => {
  const prisma = new PrismaClient();

  beforeAll(async () => {
    await seedDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("enforces append-only ScanEvent via PostgreSQL triggers and resolves seeded asset scans", async () => {
    const env = parseEnv({
      ...process.env,
      NODE_ENV: "test",
      PUBLIC_APP_URL: "https://simdesk.hkbk.edu",
      COOKIE_SECURE: "false",
    });
    const app = await buildApp({
      env,
      prisma,
      checkDb: () => checkDatabaseHealth(prisma),
    });

    try {
      const res = await app.inject({ method: "GET", url: "/s/SIM-0421" });
      expect(res.statusCode).toBe(302);
      expect(res.headers.location).toBe(
        "https://simdesk.hkbk.edu/employee-arrival/index.html?a=SIM-0421&state=none",
      );

      const scan = await prisma.scanEvent.findFirstOrThrow({
        where: { assetId: "SIM-0421" },
        orderBy: { ts: "desc" },
      });
      expect(scan.outcome).toBe("NO_OPEN_HANDOVER");

      await expect(
        prisma.$executeRaw`UPDATE "ScanEvent" SET "outcome" = 'TAMPERED' WHERE "id" = ${scan.id}`,
      ).rejects.toThrow(/ScanEvent is append-only/i);

      await expect(
        prisma.$executeRaw`DELETE FROM "ScanEvent" WHERE "id" = ${scan.id}`,
      ).rejects.toThrow(/ScanEvent is append-only/i);
    } finally {
      await app.close();
    }
  });
});
