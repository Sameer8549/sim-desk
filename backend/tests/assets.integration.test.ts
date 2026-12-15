import { AssetStatus, AssetType, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { checkDatabaseHealth } from "../src/db/prisma.js";
import { seedDatabase } from "../src/db/seed.js";
import { allocateAssetId } from "../src/lib/id-sequence.js";
import { createOperatorUser } from "../src/scripts/user-create.js";

const runLive = process.env.LIVE_DB_TEST === "true";

describe.skipIf(!runLive)("PostgreSQL assets API integration & transaction rollback", () => {
  const prisma = new PrismaClient();
  const env = parseEnv({
    NODE_ENV: "test",
    DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://simdesk@localhost:5432/simdesk",
    CORS_ORIGIN: "http://localhost:8443",
    APP_URL: "http://localhost:8443",
  });

  let cookie = "";
  let csrfToken = "";

  beforeAll(async () => {
    await seedDatabase(prisma);
    const email = `assets-int-${Date.now()}@hkbk.edu.in`;
    await createOperatorUser(prisma, {
      email,
      name: "Assets Integration Operator",
      password: "OperatorPass123!",
    });

    const app = await buildApp({
      env,
      prisma,
      checkDb: () => checkDatabaseHealth(prisma),
    });
    try {
      const login = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email, password: "OperatorPass123!" },
      });
      cookie = (login.headers["set-cookie"] as string).split(";")[0]!;
      csrfToken = (login.json() as { csrfToken: string }).csrfToken;
    } finally {
      await app.close();
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("registers SIM, enforces 409 duplicate, filters Lost or damaged, serves QR PNG, and mutates status/return", async () => {
    const app = await buildApp({
      env,
      prisma,
      checkDb: () => checkDatabaseHealth(prisma),
    });

    try {
      const suffix = String(Date.now()).slice(-4);
      const uniqueNum = `984509${suffix}`;
      const uniqueIccid = `8991101200003200${suffix}`;

      const created = await app.inject({
        method: "POST",
        url: "/assets",
        headers: { cookie, "x-csrf-token": csrfToken },
        payload: {
          type: "SIM",
          number: uniqueNum,
          iccid: uniqueIccid,
          operator: "Airtel",
          plan: "Campus 299",
          charge: 299,
          registrationDate: "2026-12-15",
          department: "B.Tech",
        },
      });
      expect(created.statusCode).toBe(201);
      const createdId = created.json().asset.id as string;
      expect(createdId).toMatch(/^SIM-\d{4,}$/);

      // 409 duplicate
      const dup = await app.inject({
        method: "POST",
        url: "/assets",
        headers: { cookie, "x-csrf-token": csrfToken },
        payload: {
          type: "SIM",
          number: uniqueNum,
          iccid: `8991101200003299${suffix}`,
          operator: "Airtel",
          plan: "Campus 299",
          charge: 299,
          registrationDate: "2026-12-15",
        },
      });
      expect(dup.statusCode).toBe(409);
      expect(dup.json().duplicateAssetId).toBe(createdId);

      // Filter "Lost or damaged"
      const badList = await app.inject({
        method: "GET",
        url: "/assets?status=Lost%20or%20damaged",
        headers: { cookie },
      });
      expect(badList.statusCode).toBe(200);
      expect(badList.json().total).toBeGreaterThanOrEqual(2);

      // Detail + QR PNG
      const detail = await app.inject({
        method: "GET",
        url: `/assets/${createdId}`,
        headers: { cookie },
      });
      expect(detail.statusCode).toBe(200);
      expect(detail.json().qrUrl).toContain(`/employee-arrival/index.html?a=${createdId}`);

      const qr = await app.inject({
        method: "GET",
        url: `/assets/${createdId}/qr.png`,
        headers: { cookie },
      });
      expect(qr.statusCode).toBe(200);
      expect(qr.headers["content-type"]).toBe("image/png");
      expect(qr.rawPayload.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

      // Direct return on seeded ISSUED SIM-0398
      const ret = await app.inject({
        method: "POST",
        url: "/assets/SIM-0398/return",
        headers: { cookie, "x-csrf-token": csrfToken },
        payload: { note: "Integration return" },
      });
      expect(ret.statusCode).toBe(200);
      expect(ret.json().asset.status).toBe("AVAILABLE");
      expect(ret.json().asset.holderId).toBeNull();
    } finally {
      await app.close();
    }
  });

  it("rolls back Asset and IdSequence in PostgreSQL if ActivityLog write fails inside transaction", async () => {
    const seqBefore = await prisma.idSequence.findUnique({ where: { prefix: "MOB" } });
    const countBefore = await prisma.asset.count();

    await expect(
      prisma.$transaction(async (tx) => {
        const id = await allocateAssetId(tx, AssetType.MOBILE);
        await tx.asset.create({
          data: {
            id,
            type: AssetType.MOBILE,
            status: AssetStatus.AVAILABLE,
            device: "Rollback Test Device",
            imei: `35920106${String(Date.now()).slice(-7)}`,
            purchaseDate: "2026-12-15",
          },
        });
        // Trigger FK failure on ActivityLog insert inside the same transaction
        await tx.activityLog.create({
          data: {
            action: "Mobile registered",
            assetId: "NON-EXISTENT-ASSET-ID",
            assetRef: id,
            details: "Should force rollback",
            actor: "Integration",
          },
        });
      }),
    ).rejects.toThrow();

    const seqAfter = await prisma.idSequence.findUnique({ where: { prefix: "MOB" } });
    const countAfter = await prisma.asset.count();
    expect(seqAfter?.lastVal).toBe(seqBefore?.lastVal);
    expect(countAfter).toBe(countBefore);
  });
});
