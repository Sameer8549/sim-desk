import { AssetStatus, BillLineCategory, BillStatus, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { checkDatabaseHealth } from "../src/db/prisma.js";
import { seedDatabase } from "../src/db/seed.js";
import { createOperatorUser } from "../src/scripts/user-create.js";

const runLive = process.env.LIVE_DB_TEST === "true";

describe.skipIf(!runLive)(
  "PostgreSQL analytics summary, series asset filters, and report exports",
  () => {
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
      const email = `analytics-live-${Date.now()}@hkbk.edu.in`;
      await createOperatorUser(prisma, {
        email,
        name: "Live Analytics Operator",
        password: "AnalyticsLive!2026",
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
          payload: { email, password: "AnalyticsLive!2026" },
        });
        expect(login.statusCode).toBe(200);
        cookie = String(login.headers["set-cookie"]).split(";")[0]!;
        csrfToken = (login.json() as { csrfToken: string }).csrfToken;
      } finally {
        await app.close();
      }
    });

    afterAll(async () => {
      await prisma.$disconnect();
    });

    it("passes analytics datapoint filters to GET /assets and generates logged reports + /reports/recent", async () => {
      const app = await buildApp({
        env,
        prisma,
        checkDb: () => checkDatabaseHealth(prisma),
      });

      try {
        // Seed two compared bills in PostgreSQL for isolated test months 2025-04 and 2025-05
        for (const [month, amount] of [
          ["2025-04", 399],
          ["2025-05", 598],
        ] as const) {
          const bill = await prisma.bill.create({
            data: {
              month,
              provider: "Airtel",
              fileName: `live_${month}.csv`,
              status: BillStatus.COMPARED,
              totalBilled: amount,
              totalExpected: 399,
              lineCount: 1,
            },
          });
          await prisma.billLine.create({
            data: {
              billId: bill.id,
              lineNumber: 1,
              rawNumber: "9900814738",
              normalizedNumber: "9900814738",
              assetId: "SIM-0419",
              billedAmount: amount,
              expectedAmount: 399,
              category: amount > 399 ? BillLineCategory.EXCEPTION : BillLineCategory.MATCHED,
              reason: amount > 399 ? "Unusually high" : "Matched",
            },
          });
        }

        const sum = await app.inject({
          method: "GET",
          url: "/analytics/summary?period=custom&from=2025-05&to=2025-05&compare=previous",
          headers: { cookie },
        });
        expect(sum.statusCode).toBe(200);
        expect(sum.json().metrics.monthlySpend.value).toBe(598);

        const series = await app.inject({
          method: "GET",
          url: "/analytics/series?chart=allocation&period=last3Months&groupBy=department",
          headers: { cookie },
        });
        expect(series.statusCode).toBe(200);
        const firstPoint = series.json().points[0] as { filter: Record<string, string> };
        const qs = new URLSearchParams(firstPoint.filter).toString();

        // Filter object works directly against GET /assets
        const assetsRes = await app.inject({
          method: "GET",
          url: `/assets?${qs}`,
          headers: { cookie },
        });
        expect(assetsRes.statusCode).toBe(200);
        expect(Array.isArray(assetsRes.json().assets)).toBe(true);

        // Generate XLSX report & verify ReportDownload + ActivityLog
        const xlsxRes = await app.inject({
          method: "POST",
          url: "/reports",
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: {
            report: "Monthly bill comparison",
            groupBy: "month",
            range: { from: "2025-04", to: "2025-05" },
            format: "xlsx",
          },
        });
        expect(xlsxRes.statusCode).toBe(200);
        expect(xlsxRes.headers["x-report-id"]).toBeTruthy();

        const recent = await app.inject({
          method: "GET",
          url: "/reports/recent",
          headers: { cookie },
        });
        expect(recent.statusCode).toBe(200);
        expect(recent.json().downloads.length).toBeGreaterThanOrEqual(1);

        const logs = await prisma.activityLog.findMany({
          where: { action: "Report generated" },
        });
        expect(logs.length).toBeGreaterThanOrEqual(1);
        expect((await prisma.asset.findUnique({ where: { id: "SIM-0381" } }))?.status).toBe(
          AssetStatus.INACTIVE,
        );
      } finally {
        await app.close();
      }
    });
  },
);
