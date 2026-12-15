import { PrismaClient } from "@prisma/client";

export type DbHealthResult = { ok: true; latencyMs: number } | { ok: false; error: string };

/** Creates a PrismaClient configured for PostgreSQL. */
export function createPrismaClient(databaseUrl?: string): PrismaClient {
  return new PrismaClient(
    databaseUrl
      ? {
          datasources: {
            db: { url: databaseUrl },
          },
        }
      : undefined,
  );
}

/** Verifies PostgreSQL connectivity using a lightweight SELECT 1 query. */
export async function checkDatabaseHealth(prisma: PrismaClient): Promise<DbHealthResult> {
  const start = performance.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return {
      ok: true,
      latencyMs: Math.round((performance.now() - start) * 100) / 100,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Database check failed",
    };
  }
}
