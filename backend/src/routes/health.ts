import type { FastifyInstance } from "fastify";
import type { DbHealthResult } from "../db/pool.js";

export interface HealthRouteDeps {
  checkDb: () => Promise<DbHealthResult>;
}

function livenessPayload() {
  return {
    status: "ok" as const,
    service: "sim-desk-backend" as const,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  };
}

/** Registers liveness and database-backed readiness health endpoints. */
export async function registerHealthRoutes(
  app: FastifyInstance,
  deps: HealthRouteDeps,
): Promise<void> {
  app.get("/health", async () => livenessPayload());
  app.get("/health/live", async () => livenessPayload());

  app.get("/health/ready", async (_request, reply) => {
    const db = await deps.checkDb();
    const timestamp = new Date().toISOString();

    if (!db.ok) {
      return reply.status(503).send({
        status: "not_ready",
        database: "down",
        timestamp,
      });
    }

    return reply.status(200).send({
      status: "ready",
      database: "up",
      latencyMs: db.latencyMs,
      timestamp,
    });
  });
}
