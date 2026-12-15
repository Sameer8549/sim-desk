import { AssetStatus, AssetType, PrismaClient } from "@prisma/client";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { checkDatabaseHealth, createPrismaClient } from "../src/db/prisma.js";
import { seedDatabase } from "../src/db/seed.js";
import { createOperatorUser } from "../src/scripts/user-create.js";

const runTestcontainers = process.env.RUN_TESTCONTAINERS === "true" || process.env.CI === "true";

describe.skipIf(!runTestcontainers)("Testcontainers PostgreSQL 16 full-stack integration", () => {
  let container: StartedPostgreSqlContainer;
  let prisma: PrismaClient;

  beforeAll(async () => {
    container = await new PostgreSqlContainer("postgres:16-alpine").start();
    const databaseUrl = container.getConnectionUri();

    const prismaBin = path.resolve(
      process.cwd(),
      "node_modules",
      ".bin",
      process.platform === "win32" ? "prisma.cmd" : "prisma",
    );
    execFileSync(prismaBin, ["migrate", "deploy"], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: "inherit",
    });

    prisma = createPrismaClient(databaseUrl);
    await seedDatabase(prisma);
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await container?.stop();
  }, 60_000);

  it("enforces triggers, masking, DPDP privacy export/erasure, /ready, and /metrics against fresh Postgres", async () => {
    const env = parseEnv({
      NODE_ENV: "test",
      DATABASE_URL: container.getConnectionUri(),
      PUBLIC_APP_URL: "https://simdesk.hkbk.edu",
      COOKIE_SECURE: "false",
    });

    const app = await buildApp({
      env,
      prisma,
      checkDb: () => checkDatabaseHealth(prisma),
    });

    try {
      await createOperatorUser(prisma, {
        email: "tc.operator@hkbk.edu.in",
        name: "Testcontainers Op",
        password: "TcOperatorPassword!2026",
      });

      const login = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: "tc.operator@hkbk.edu.in", password: "TcOperatorPassword!2026" },
      });
      expect(login.statusCode).toBe(200);
      const cookie = login.headers["set-cookie"]!.toString().split(";")[0];
      const csrf = login.json().csrfToken as string;

      // 1. /ready and /metrics report live PostgreSQL status
      const ready = await app.inject({ method: "GET", url: "/ready" });
      expect(ready.statusCode).toBe(200);
      expect(ready.json().database).toBe("up");

      const metrics = await app.inject({ method: "GET", url: "/metrics" });
      expect(metrics.statusCode).toBe(200);
      expect(metrics.body).toContain("simdesk_assets_total");

      // 2. Append-only ActivityLog and ScanEvent triggers hold under real migrations
      await app.inject({ method: "GET", url: "/s/SIM-0421" });
      const scan = await prisma.scanEvent.findFirstOrThrow({ where: { assetId: "SIM-0421" } });
      await expect(
        prisma.$executeRaw`UPDATE "ScanEvent" SET "outcome" = 'TAMPERED' WHERE "id" = ${scan.id}`,
      ).rejects.toThrow(/ScanEvent is append-only/i);

      const log = await prisma.activityLog.findFirstOrThrow();
      await expect(
        prisma.$executeRaw`DELETE FROM "ActivityLog" WHERE "id" = ${log.id}`,
      ).rejects.toThrow(/ActivityLog is append-only/i);

      // 3. DPDP privacy workflow on dedicated employee (409 while holding asset -> return -> 200 erase)
      const emp = await prisma.employee.create({
        data: {
          name: "Dr. Privacy Test",
          employeeId: "HKBK-TC-901",
          department: "MBA",
          designation: "Professor",
          mobile: "9900011223",
        },
      });
      await prisma.asset.create({
        data: {
          id: "SIM-9901",
          type: AssetType.SIM,
          status: AssetStatus.ISSUED,
          number: "9900011223",
          iccid: "89911099000112230001",
          operator: "Airtel",
          plan: "Campus 299",
          charge: 299,
          holderId: emp.id,
          department: "MBA",
          issuedAt: new Date(),
        },
      });

      const exportRes = await app.inject({
        method: "GET",
        url: `/employees/${emp.id}/privacy/export`,
        headers: { cookie },
      });
      expect(exportRes.statusCode).toBe(200);
      expect(exportRes.json().principal.mobileMasked).toBe("99000 ••• 223");

      const blockedDelete = await app.inject({
        method: "POST",
        url: `/employees/${emp.id}/privacy/delete`,
        headers: { cookie, "x-csrf-token": csrf },
        payload: { confirm: true, reason: "DPDP test clearance" },
      });
      expect(blockedDelete.statusCode).toBe(409);

      await app.inject({
        method: "POST",
        url: "/assets/SIM-9901/return",
        headers: { cookie, "x-csrf-token": csrf },
        payload: { note: "Cleared for DPDP delete" },
      });

      const erasedRes = await app.inject({
        method: "POST",
        url: `/employees/${emp.id}/privacy/delete`,
        headers: { cookie, "x-csrf-token": csrf },
        payload: { confirm: true, reason: "DPDP test clearance" },
      });
      expect(erasedRes.statusCode).toBe(200);

      const refreshedEmp = await prisma.employee.findUniqueOrThrow({ where: { id: emp.id } });
      expect(refreshedEmp.name).toBe("Erased Employee");
      expect(refreshedEmp.mobile).toBe("0000000000");
      expect(refreshedEmp.optedOut).toBe(true);
    } finally {
      await app.close();
    }
  });
});
