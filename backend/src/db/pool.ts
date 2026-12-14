import { Pool } from "pg";

export type DbHealthResult =
  | { ok: true; latencyMs: number }
  | { ok: false; error: string };

/** Creates a PostgreSQL connection pool for the SIM Desk backend. */
export function createPool(databaseUrl: string): Pool {
  return new Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 3_000,
  });
}

/** Verifies PostgreSQL connectivity with a lightweight SELECT 1 probe. */
export async function checkDatabaseHealth(pool: Pool): Promise<DbHealthResult> {
  const start = performance.now();
  try {
    await pool.query("SELECT 1");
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
