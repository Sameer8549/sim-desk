import { AssetStatus, AssetType, NotificationStatus, PrismaClient } from "@prisma/client";
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { checkDatabaseHealth } from "../src/db/prisma.js";
import { ConsoleProvider } from "../src/notifications/providers.js";
import { NotificationService } from "../src/notifications/service.js";
import { createOperatorUser } from "../src/scripts/user-create.js";

const runLive = process.env.LIVE_DB_TEST === "true";

describe.skipIf(!runLive)(
  "PostgreSQL notifications, quiet hours, chase, weekly digest, and webhooks",
  () => {
    const env = parseEnv({
      NODE_ENV: "test",
      DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://simdesk@localhost:5432/simdesk",
      CORS_ORIGIN: "http://localhost:8443",
      APP_URL: "http://localhost:8443",
      WHATSAPP_APP_SECRET: "live-db-meta-secret",
      WHATSAPP_VERIFY_TOKEN: "live-db-verify-token",
    });

    const prisma = new PrismaClient();
    let cookie = "";
    let csrfToken = "";

    beforeAll(async () => {
      const email = `notify-${Date.now()}@hkbk.edu.in`;
      const secret = "NotifyTestPass!2026";
      await createOperatorUser(prisma, {
        email,
        name: "Notify Operator",
        password: secret,
      });

      const app = await buildApp({
        env,
        prisma,
        checkDb: () => checkDatabaseHealth(prisma),
      });
      const loginRes = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email, password: secret },
      });
      expect(loginRes.statusCode).toBe(200);
      csrfToken = loginRes.json().csrfToken as string;
      const setCookie = loginRes.headers["set-cookie"];
      cookie = (Array.isArray(setCookie) ? setCookie[0] : (setCookie ?? "")).split(";")[0];
      await app.close();
    });

    afterAll(async () => {
      await prisma.$disconnect();
    });

    it("persists QUEUED/SENT/DELIVERED statuses, logs Reminder sent on chase, enforces STOP, and defaults weeklyDigest=true", async () => {
      const provider = new ConsoleProvider(() => {});
      const service = new NotificationService(prisma, provider, "Asia/Kolkata");
      const app = await buildApp({
        env,
        prisma,
        notificationProvider: provider,
        notificationService: service,
        checkDb: () => checkDatabaseHealth(prisma),
      });

      try {
        const settingsRes = await app.inject({
          method: "GET",
          url: "/settings/notifications",
          headers: { cookie },
        });
        expect(settingsRes.statusCode).toBe(200);
        expect(settingsRes.json().settings.weeklyDigest).toBe(true);

        const suffix = String(Date.now()).slice(-4);
        const emp = await prisma.employee.create({
          data: {
            name: "Live Notify Holder",
            employeeId: `HKBK-NF-${suffix}`,
            department: "B.Tech",
            mobile: `984511${suffix}`,
          },
        });

        const assetId = `SIM-94${suffix}`;
        await prisma.asset.create({
          data: {
            id: assetId,
            type: AssetType.SIM,
            status: AssetStatus.ISSUED,
            number: `984584${suffix}`,
            iccid: `8991101200003284${suffix}`,
            operator: "Airtel",
            plan: "Campus 299",
            charge: 299,
            department: "B.Tech",
            holderId: emp.id,
            issuedAt: new Date("2026-11-01T08:00:00Z"),
            dueDate: new Date("2026-12-01T08:00:00Z"),
          },
        });

        // 1. Quiet hours hold in live Postgres
        const quietOutcome = await service.sendToEmployee({
          employeeId: emp.id,
          assetId,
          template: "due_reminder",
          params: { dueDate: "2026-12-01" },
          now: new Date("2026-12-15T17:00:00Z"), // 22:30 IST
        });
        expect(quietOutcome.status).toBe("QUEUED");

        // Morning flush in live Postgres
        const flushed = await service.flushQueuedNotifications(new Date("2026-12-16T04:00:00Z")); // 09:30 IST
        expect(flushed.sent).toBeGreaterThanOrEqual(1);

        const flushedRow = await prisma.notification.findUnique({
          where: { id: quietOutcome.notificationId! },
        });
        expect(flushedRow?.status).toBe(NotificationStatus.SENT);
        expect(flushedRow?.providerMessageId).toBeTruthy();

        // 2. Delivery receipt via signed Meta webhook transitions SENT -> DELIVERED
        const deliveryPayload = JSON.stringify({
          entry: [
            {
              changes: [
                {
                  value: {
                    statuses: [
                      {
                        id: flushedRow!.providerMessageId,
                        status: "delivered",
                        timestamp: "1797319000",
                      },
                    ],
                  },
                },
              ],
            },
          ],
        });
        const deliverySig =
          "sha256=" +
          createHmac("sha256", env.WHATSAPP_APP_SECRET!).update(deliveryPayload).digest("hex");

        const webhookDelivery = await app.inject({
          method: "POST",
          url: "/webhooks/whatsapp",
          headers: {
            "content-type": "application/json",
            "x-hub-signature-256": deliverySig,
          },
          payload: deliveryPayload,
        });
        expect(webhookDelivery.statusCode).toBe(200);
        expect(
          (await prisma.notification.findUnique({ where: { id: flushedRow!.id } }))?.status,
        ).toBe(NotificationStatus.DELIVERED);

        // 3. POST /assets/:id/chase (whatsapp) writes "Reminder sent" (or QUEUED if currently night UTC/IST)
        const chaseRes = await app.inject({
          method: "POST",
          url: `/assets/${assetId}/chase`,
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: { mode: "whatsapp", note: "Second follow-up" },
        });
        expect(chaseRes.statusCode).toBe(200);
        expect(["SENT", "QUEUED"]).toContain(chaseRes.json().notification.status);

        // 4. Inbound STOP via signed Meta webhook flips optedOut = true and blocks future chase sends
        const stopPayload = JSON.stringify({
          entry: [
            {
              changes: [
                {
                  value: {
                    messages: [
                      {
                        from: `91${emp.mobile}`,
                        type: "text",
                        text: { body: "STOP" },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        });
        const stopSig =
          "sha256=" +
          createHmac("sha256", env.WHATSAPP_APP_SECRET!).update(stopPayload).digest("hex");
        const stopRes = await app.inject({
          method: "POST",
          url: "/webhooks/whatsapp",
          headers: {
            "content-type": "application/json",
            "x-hub-signature-256": stopSig,
          },
          payload: stopPayload,
        });
        expect(stopRes.statusCode).toBe(200);
        expect(stopRes.json().optOuts).toBe(1);

        const chaseAfterStop = await app.inject({
          method: "POST",
          url: `/assets/${assetId}/chase`,
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: { mode: "whatsapp" },
        });
        expect(chaseAfterStop.statusCode).toBe(200);
        expect(chaseAfterStop.json().notification.status).toBe("OPTED_OUT");

        const logs = await prisma.activityLog.findMany({ where: { assetId } });
        expect(logs.some((l) => l.action === "Reminder sent")).toBe(true);
      } finally {
        await app.close();
      }
    });
  },
);
