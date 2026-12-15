import { AssetType, type Prisma } from "@prisma/client";

/**
 * Atomically allocates the next sequential asset ID (e.g. SIM-0422, MOB-0193)
 * inside an active Prisma transaction so concurrent registrations never collide.
 */
export async function allocateAssetId(
  tx: Prisma.TransactionClient,
  type: AssetType,
): Promise<string> {
  const prefix = type === AssetType.SIM ? "SIM" : "MOB";

  const rows = await tx.$queryRaw<Array<{ lastVal: number }>>`
    INSERT INTO "IdSequence" ("prefix", "lastVal", "updatedAt")
    VALUES (${prefix}, 1, NOW())
    ON CONFLICT ("prefix") DO UPDATE
      SET "lastVal" = "IdSequence"."lastVal" + 1,
          "updatedAt" = NOW()
    RETURNING "lastVal"
  `;

  const nextVal = rows[0]?.lastVal;
  if (typeof nextVal !== "number") {
    throw new Error(`Failed to allocate ID sequence for prefix ${prefix}`);
  }

  return `${prefix}-${String(nextVal).padStart(4, "0")}`;
}
