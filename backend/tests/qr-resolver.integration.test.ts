import { AssetStatus, AssetType, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { checkDatabaseHealth } from "../src/db/prisma.js";
import { seedDatabase } from "../src/db/seed.js";
import { allocateAssetId } from "../src/lib/id-sequence.js";

const runLive = process.env.LIVE_DB_TEST === "true";

describe.skipIf(!runLive)("QR resolver & append-only ScanEvent integration", () => {
  const prisma = new PrismaClient();

  beforeAll(async () => {
    await seedDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("enforces append-only ScanEvent via PostgreSQL triggers and resolves fresh asset scans", async () => {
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

    const freshId = await prisma.$transaction(async (tx) => {
      const id = await allocateAssetId(tx, AssetType.SIM);
      const uniqueNum = `9${String(Date.now()).slice(-9)}`;
      await tx.asset.create({
        data: {
          id,
          type: AssetType.SIM,
          status: AssetStatus.AVAILABLE,
          number: uniqueNum,
          iccid: `899110${uniqueNum}0001`,
          operator: "Airtel",
          plan: "Campus 299",
          charge: 299,
        },
      });
      return id;
    });

    try {
      const res = await app.inject({ method: "GET", url: `/s/${freshId}` });
      expect(res.statusCode).toBe(302);
      expect(res.headers.location).toBe(
        `https://simdesk.hkbk.edu/employee-arrival/index.html?a=${freshId}&state=none`,
      );

      const scan = await prisma.scanEvent.findFirstOrThrow({
        where: { assetId: freshId },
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
