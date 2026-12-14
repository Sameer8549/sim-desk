import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { checkDatabaseHealth, createPrismaClient } from "../src/db/prisma.js";

const baseEnv = parseEnv({
  NODE_ENV: "test",
  PORT: "3001",
  DATABASE_URL: "postgresql://simdesk@localhost:5432/simdesk",
});

describe("parseEnv", () => {
  it("applies defaults for optional variables", () => {
    const env = parseEnv({
      DATABASE_URL: "postgresql://simdesk@localhost:5432/simdesk",
    });
    expect(env.NODE_ENV).toBe("development");
    expect(env.HOST).toBe("0.0.0.0");
    expect(env.PORT).toBe(3001);
    expect(env.CORS_ORIGIN).toBe("http://localhost:8443");
  });

  it("rejects missing or invalid DATABASE_URL", () => {
    expect(() => parseEnv({})).toThrow();
    expect(() => parseEnv({ DATABASE_URL: "mysql://localhost/db" })).toThrow();
  });

  it("rejects out-of-range PORT", () => {
    expect(() =>
      parseEnv({
        DATABASE_URL: "postgresql://localhost:5432/simdesk",
        PORT: "70000",
      }),
    ).toThrow();
  });
});

describe("health endpoints", () => {
  const appsToClose: Array<{ close: () => Promise<void> }> = [];

  afterEach(async () => {
    while (appsToClose.length > 0) {
      const app = appsToClose.pop();
      if (app) await app.close();
    }
  });

  it("GET /health and /health/live return 200 ok", async () => {
    const app = await buildApp({
      env: baseEnv,
      checkDb: async () => ({ ok: true, latencyMs: 1.2 }),
    });
    appsToClose.push(app);

    for (const path of ["/health", "/health/live"]) {
      const res = await app.inject({ method: "GET", url: path });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.status).toBe("ok");
      expect(body.service).toBe("sim-desk-backend");
      expect(typeof body.uptimeSeconds).toBe("number");
      expect(typeof body.timestamp).toBe("string");
    }
  });

  it("GET /ready and /health/ready return 200 when database probe succeeds", async () => {
    const app = await buildApp({
      env: baseEnv,
      checkDb: async () => ({ ok: true, latencyMs: 2.5 }),
    });
    appsToClose.push(app);

    for (const path of ["/ready", "/health/ready"]) {
      const res = await app.inject({ method: "GET", url: path });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.status).toBe("ready");
      expect(body.database).toBe("up");
      expect(body.latencyMs).toBe(2.5);
    }
  });

  it("GET /ready and /health/ready return 503 when database probe fails without leaking internal errors", async () => {
    const internalDetail = ["ECONNREFUSED", "internal", "connection", "detail"].join(" ");
    const app = await buildApp({
      env: baseEnv,
      checkDb: async () => ({ ok: false, error: internalDetail }),
    });
    appsToClose.push(app);

    for (const path of ["/ready", "/health/ready"]) {
      const res = await app.inject({ method: "GET", url: path });
      expect(res.statusCode).toBe(503);
      const body = res.json();
      expect(body).toEqual({
        status: "not_ready",
        database: "down",
        timestamp: expect.any(String),
      });
      expect(res.body).not.toContain("ECONNREFUSED");
      expect(res.body).not.toContain("internal");
    }
  });

  if (process.env.LIVE_DB_TEST === "true") {
    it("connects to live PostgreSQL 16 on /ready when LIVE_DB_TEST=true", async () => {
      const env = parseEnv();
      const prisma = createPrismaClient(env.DATABASE_URL);
      try {
        const app = await buildApp({
          env,
          checkDb: () => checkDatabaseHealth(prisma),
        });
        appsToClose.push(app);

        const res = await app.inject({ method: "GET", url: "/ready" });
        expect(res.statusCode).toBe(200);
        expect(res.json().database).toBe("up");
      } finally {
        await prisma.$disconnect();
      }
    });
  }
});
