import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { DbHealthResult } from "../db/prisma.js";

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

/** Registers liveness (/health, /health/live) and readiness (/ready, /health/ready) endpoints. */
export async function registerHealthRoutes(
  app: FastifyInstance,
  deps: HealthRouteDeps,
): Promise<void> {
  app.get("/health", async () => livenessPayload());
  app.get("/health/live", async () => livenessPayload());

  const handleReady = async (_request: FastifyRequest, reply: FastifyReply) => {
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
  };

  app.get("/ready", handleReady);
  app.get("/health/ready", handleReady);
}
