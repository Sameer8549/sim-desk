import { AssetType, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedDatabase } from "../src/db/seed.js";
import { allocateAssetId } from "../src/lib/id-sequence.js";

const runLive = process.env.LIVE_DB_TEST === "true";

describe.skipIf(!runLive)("PostgreSQL schema, triggers, ID sequence, and seed", () => {
  const prisma = new PrismaClient();

  beforeAll(async () => {
    await seedDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("seeds employees, assets, sequences, and activity log matching store.ts", async () => {
    const [assetCount, employeeCount, logCount, simSeq, mobSeq] = await Promise.all([
      prisma.asset.count(),
      prisma.employee.count(),
      prisma.activityLog.count(),
      prisma.idSequence.findUnique({ where: { prefix: "SIM" } }),
      prisma.idSequence.findUnique({ where: { prefix: "MOB" } }),
    ]);

    expect(assetCount).toBeGreaterThanOrEqual(13);
    expect(employeeCount).toBeGreaterThanOrEqual(4);
    expect(logCount).toBeGreaterThanOrEqual(13);
    expect(simSeq?.lastVal).toBeGreaterThanOrEqual(421);
    expect(mobSeq?.lastVal).toBeGreaterThanOrEqual(192);
  });

  it("enforces append-only ActivityLog via PostgreSQL triggers (rejects UPDATE and DELETE)", async () => {
    const entry = await prisma.activityLog.create({
      data: {
        action: "Trigger test",
        assetRef: "—",
        details: "Verify UPDATE and DELETE fail at DB trigger level",
        actor: "Vitest",
      },
    });

    await expect(
      prisma.$executeRaw`UPDATE "ActivityLog" SET "details" = 'tampered' WHERE "id" = ${entry.id}`,
    ).rejects.toThrow(/ActivityLog is append-only/i);

    await expect(
      prisma.$executeRaw`DELETE FROM "ActivityLog" WHERE "id" = ${entry.id}`,
    ).rejects.toThrow(/ActivityLog is append-only/i);

    const preserved = await prisma.activityLog.findUnique({ where: { id: entry.id } });
    expect(preserved?.details).toBe("Verify UPDATE and DELETE fail at DB trigger level");
  });

  it("allocates unique sequential asset IDs under concurrent transactions", async () => {
    const allocated = await Promise.all(
      Array.from({ length: 10 }, () =>
        prisma.$transaction((tx) => allocateAssetId(tx, AssetType.SIM)),
      ),
    );

    expect(new Set(allocated).size).toBe(10);
    for (const id of allocated) {
      expect(id).toMatch(/^SIM-\d{4,}$/);
    }
  });
});
