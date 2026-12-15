import { AssetStatus, NotificationStatus, type PrismaClient } from "@prisma/client";
import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import {
  ConsoleProvider,
  createNotificationProvider,
  TwilioProvider,
  WhatsAppCloudProvider,
  type NotificationProvider,
} from "../src/notifications/providers.js";
import {
  getNextMorningWindow,
  getNotificationSettings,
  isQuietHours,
  NotificationRuleError,
  NotificationService,
} from "../src/notifications/service.js";
import {
  MAX_NOTIFICATION_TEMPLATE_LENGTH,
  NOTIFICATION_TEMPLATES,
  renderNotificationTemplate,
} from "../src/notifications/templates.js";
import { computeTwilioSignature } from "../src/routes/webhooks.js";

function createNotificationPrismaStub(options?: {
  optedOut?: boolean;
  weeklyDigest?: boolean;
  assetHolderId?: string;
}) {
  const employees = [
    {
      id: "EMP-1",
      name: "Asha Rao",
      employeeId: "HKBK-EMP-1001",
      department: "B.Tech",
      mobile: "9845018201",
      optedOut: options?.optedOut ?? false,
    },
    {
      id: "EMP-2",
      name: "Other Staff",
      employeeId: "HKBK-EMP-1002",
      department: "MBA",
      mobile: "9845099999",
      optedOut: false,
    },
  ];

  const assets = [
    {
      id: "SIM-0419",
      status: AssetStatus.ISSUED,
      holderId: options?.assetHolderId ?? "EMP-1",
      dueDate: new Date("2026-12-10T08:00:00Z"),
    },
  ];

  const notifications: Array<Record<string, unknown>> = [];
  const activityLogs: Array<Record<string, unknown>> = [];
  const settings = new Map<string, unknown>();
  if (options?.weeklyDigest !== undefined) {
    settings.set("notifications", {
      weeklyDigest: options.weeklyDigest,
      quietHoursEnabled: true,
      quietHoursStart: 21,
      quietHoursEnd: 9,
      timeZone: "Asia/Kolkata",
    });
  }

  let idCounter = 1;

  const stub = {
    setting: {
      findUnique: async ({ where }: { where: { key: string } }) =>
        settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null,
      upsert: async ({
        where,
        update,
        create,
      }: {
        where: { key: string };
        update: { value: unknown };
        create: { key: string; value: unknown };
      }) => {
        const val = settings.has(where.key) ? update.value : create.value;
        settings.set(where.key, val);
        return { key: where.key, value: val };
      },
    },
    employee: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        employees.find((e) => e.id === where.id) ?? null,
      findMany: async ({ where }: { where: { OR?: Array<{ mobile: string }> } }) => {
        const targets = (where.OR ?? []).map((x) => x.mobile);
        return employees.filter((e) => targets.includes(e.mobile));
      },
      update: async ({ where, data }: { where: { id: string }; data: { optedOut?: boolean } }) => {
        const emp = employees.find((e) => e.id === where.id)!;
        if (data.optedOut !== undefined) emp.optedOut = data.optedOut;
        return emp;
      },
    },
    asset: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        assets.find((a) => a.id === where.id) ?? null,
      findMany: async () =>
        assets.map((a) => ({
          ...a,
          holder: employees.find((e) => e.id === a.holderId) ?? null,
        })),
    },
    notification: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `NOTIF-${idCounter++}`,
          retryCount: 0,
          scheduledFor: null,
          sentAt: null,
          deliveredAt: null,
          failedAt: null,
          error: null,
          providerMessageId: null,
          createdAt: new Date(),
          ...data,
        };
        notifications.push(row);
        return row;
      },
      findUnique: async ({ where }: { where: { id?: string; providerMessageId?: string } }) => {
        if (where.id) return notifications.find((n) => n.id === where.id) ?? null;
        if (where.providerMessageId) {
          return notifications.find((n) => n.providerMessageId === where.providerMessageId) ?? null;
        }
        return null;
      },
      findMany: async ({
        where,
      }: {
        where?: { status?: NotificationStatus; OR?: Array<Record<string, unknown>> };
      }) => {
        const nowMs = Date.now();
        return notifications
          .filter((n) => {
            if (where?.status && n.status !== where.status) return false;
            if (where?.OR) {
              const sf = n.scheduledFor as Date | null;
              const matched = where.OR.some((cond) => {
                if ("scheduledFor" in cond && cond.scheduledFor === null) return sf === null;
                if (
                  "scheduledFor" in cond &&
                  typeof cond.scheduledFor === "object" &&
                  cond.scheduledFor !== null &&
                  "lte" in cond.scheduledFor
                ) {
                  const lte = (cond.scheduledFor as { lte: Date }).lte;
                  return sf !== null && sf.getTime() <= (lte?.getTime() ?? nowMs);
                }
                return false;
              });
              if (!matched) return false;
            }
            return true;
          })
          .map((n) => ({
            ...n,
            employee: employees.find((e) => e.id === n.employeeId) ?? null,
          }));
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = notifications.find((n) => n.id === where.id)!;
        Object.assign(row, data);
        return row;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { employeeId?: string; status?: NotificationStatus };
        data: Record<string, unknown>;
      }) => {
        let count = 0;
        for (const n of notifications) {
          if (where.employeeId && n.employeeId !== where.employeeId) continue;
          if (where.status && n.status !== where.status) continue;
          Object.assign(n, data);
          count += 1;
        }
        return { count };
      },
    },
    activityLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        activityLogs.push(data);
        return data;
      },
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(stub),
  };

  return {
    prisma: stub as unknown as PrismaClient,
    state: { employees, assets, notifications, activityLogs },
  };
}

const baseEnv = parseEnv({
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://simdesk@localhost:5432/simdesk",
  WHATSAPP_APP_SECRET: "unit-test-meta-app-secret",
  WHATSAPP_VERIFY_TOKEN: "unit-test-verify-token",
  TWILIO_AUTH_TOKEN: "unit-test-twilio-token",
  WEBHOOK_BASE_URL: "http://localhost:3001",
});

describe("Notification templates, providers, rules, and webhooks", () => {
  const apps: Array<{ close: () => Promise<void> }> = [];
  afterEach(async () => {
    while (apps.length > 0) {
      await apps.pop()?.close();
    }
  });

  it("renders all 9 plain-English templates under 300 characters", () => {
    expect(NOTIFICATION_TEMPLATES).toHaveLength(9);

    for (const template of NOTIFICATION_TEMPLATES) {
      const rendered = renderNotificationTemplate(template, {
        assetId: "SIM-0419",
        code: "482913",
        link: "https://simdesk.hkbk.edu.in/h/abc12345",
        dueDate: "2026-12-20",
        expiresMinutes: 10,
        condition: "GOOD",
        kind: "ISSUE",
      });
      expect(rendered.body.length).toBeGreaterThan(20);
      expect(rendered.body.length).toBeLessThanOrEqual(MAX_NOTIFICATION_TEMPLATE_LENGTH);
      expect(rendered.metaTemplateName).toMatch(/^simdesk_/);
    }
  });

  it("selects ConsoleProvider by default and supports WhatsAppCloudProvider and TwilioProvider", async () => {
    const logged: string[] = [];
    const consoleProvider = new ConsoleProvider((line) => logged.push(line));
    const consoleRes = await consoleProvider.send("9845018201", "one_time_code", {
      code: "654321",
      expiresMinutes: 10,
    });
    expect(consoleRes.provider).toBe("console");
    expect(consoleRes.providerMessageId).toMatch(/^console_/);
    // Raw mobile number must be masked in console logs
    expect(logged[0]).not.toContain("9845018201");
    expect(logged[0]).toContain("98450 ••• 201");

    expect(createNotificationProvider(baseEnv).name).toBe("console");

    const metaFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ messages: [{ id: "wamid.test.001" }] }),
    })) as unknown as typeof fetch;
    const waProvider = new WhatsAppCloudProvider({
      phoneNumberId: "1234567890",
      accessToken: "meta-test-token",
      fetchImpl: metaFetch,
    });
    const waRes = await waProvider.send("9845018201", "due_reminder", {
      assetId: "SIM-0419",
      dueDate: "2026-12-20",
    });
    expect(waRes.providerMessageId).toBe("wamid.test.001");
    expect(metaFetch).toHaveBeenCalledTimes(1);

    const twilioFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ sid: "SM_UNIT_001" }),
    })) as unknown as typeof fetch;
    const twilioProvider = new TwilioProvider({
      accountSid: "SID_UNIT_TEST",
      authToken: "twilio-unit-token",
      fromNumber: "+918041234567",
      fetchImpl: twilioFetch,
    });
    const twRes = await twilioProvider.send("9845018201", "approved", {
      kind: "issue",
      assetId: "SIM-0419",
      dueDate: "2027-01-19",
    });
    expect(twRes.providerMessageId).toBe("SM_UNIT_001");
    expect(twilioFetch).toHaveBeenCalledTimes(1);
  });

  it("enforces holder-only delivery and honors Employee.optedOut", async () => {
    const { prisma, state } = createNotificationPrismaStub({ optedOut: false });
    const sendMock = vi.fn(async () => ({
      provider: "mock",
      providerMessageId: "msg-1",
      renderedBody: "ok",
    }));
    const service = new NotificationService(prisma, { name: "mock", send: sendMock });

    // Non-holder rejected
    await expect(
      service.sendToEmployee({
        employeeId: "EMP-2",
        assetId: "SIM-0419",
        template: "due_reminder",
        now: new Date("2026-12-15T06:00:00Z"),
      }),
    ).rejects.toBeInstanceOf(NotificationRuleError);
    expect(sendMock).not.toHaveBeenCalled();

    // Opted-out employee skipped cleanly
    const optedStub = createNotificationPrismaStub({ optedOut: true });
    const optedService = new NotificationService(optedStub.prisma, {
      name: "mock",
      send: sendMock,
    });
    const skipped = await optedService.sendToEmployee({
      employeeId: "EMP-1",
      assetId: "SIM-0419",
      template: "due_reminder",
      now: new Date("2026-12-15T06:00:00Z"),
    });
    expect(skipped).toEqual({ status: "OPTED_OUT", notificationId: null });
    expect(sendMock).not.toHaveBeenCalled();
    expect(optedStub.state.notifications).toHaveLength(0);
    expect(state.activityLogs).toHaveLength(0);
  });

  it("holds notifications during quiet hours (9 PM to 9 AM IST) until morning and flushes cleanly", async () => {
    const { prisma, state } = createNotificationPrismaStub();
    const sendMock = vi.fn(async () => ({
      provider: "mock",
      providerMessageId: "msg-morning-1",
      renderedBody: "ok",
    }));
    const service = new NotificationService(
      prisma,
      { name: "mock", send: sendMock },
      "Asia/Kolkata",
    );

    // 22:00 IST = 16:30 UTC (inside quiet hours 21:00 - 09:00)
    const tenPmIst = new Date("2026-12-15T16:30:00Z");
    expect(isQuietHours(tenPmIst, "Asia/Kolkata")).toBe(true);
    const expectedMorning = getNextMorningWindow(tenPmIst, "Asia/Kolkata");
    expect(expectedMorning.toISOString()).toBe("2026-12-16T03:30:00.000Z"); // 09:00 IST

    const queued = await service.sendToEmployee({
      employeeId: "EMP-1",
      assetId: "SIM-0419",
      template: "overdue_3d",
      params: { dueDate: "2026-12-12" },
      now: tenPmIst,
    });
    expect(queued.status).toBe("QUEUED");
    expect(sendMock).not.toHaveBeenCalled();
    expect(state.notifications[0]?.status).toBe(NotificationStatus.QUEUED);
    expect(state.activityLogs).toHaveLength(0);

    // Still 08:00 IST -> flush does not dispatch early
    const eightAmIst = new Date("2026-12-16T02:30:00Z");
    expect(isQuietHours(eightAmIst, "Asia/Kolkata")).toBe(true);
    const earlyFlush = await service.flushQueuedNotifications(eightAmIst);
    expect(earlyFlush.sent).toBe(0);
    expect(sendMock).not.toHaveBeenCalled();

    // At 09:05 IST -> flush sends queued reminder and writes "Reminder sent"
    const nineOhFiveIst = new Date("2026-12-16T03:35:00Z");
    expect(isQuietHours(nineOhFiveIst, "Asia/Kolkata")).toBe(false);
    const morningFlush = await service.flushQueuedNotifications(nineOhFiveIst);
    expect(morningFlush).toEqual({ checked: 1, sent: 1, failed: 0, skippedOptedOut: 0 });
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(state.notifications[0]?.status).toBe(NotificationStatus.SENT);
    expect(state.activityLogs.some((l) => l.action === "Reminder sent")).toBe(true);
  });

  it("retries once on provider error, succeeds on retry or logs Notification failed after 2nd error", async () => {
    const awakeTime = new Date("2026-12-15T06:00:00Z"); // 11:30 IST

    // Case 1: fails once, succeeds on retry
    const okStub = createNotificationPrismaStub();
    let calls = 0;
    const retryOkProvider: NotificationProvider = {
      name: "mock",
      send: async () => {
        calls += 1;
        if (calls === 1) throw new Error("Temporary 503");
        return { provider: "mock", providerMessageId: "msg-retry-ok", renderedBody: "ok" };
      },
    };
    const svcOk = new NotificationService(okStub.prisma, retryOkProvider);
    const resOk = await svcOk.sendToEmployee({
      employeeId: "EMP-1",
      assetId: "SIM-0419",
      template: "due_reminder",
      now: awakeTime,
    });
    expect(resOk).toEqual({
      status: "SENT",
      notificationId: "NOTIF-1",
      providerMessageId: "msg-retry-ok",
    });
    expect(calls).toBe(2);
    expect(okStub.state.notifications[0]?.retryCount).toBe(1);
    expect(okStub.state.activityLogs[0]?.action).toBe("Reminder sent");

    // Case 2: fails twice -> marks FAILED and logs failure
    const failStub = createNotificationPrismaStub();
    const failProvider: NotificationProvider = {
      name: "mock",
      send: vi.fn(async () => {
        throw new Error("Gateway down for +919845018201");
      }),
    };
    const svcFail = new NotificationService(failStub.prisma, failProvider);
    const resFail = await svcFail.sendToEmployee({
      employeeId: "EMP-1",
      assetId: "SIM-0419",
      template: "due_reminder",
      now: awakeTime,
    });
    expect(resFail.status).toBe("FAILED");
    expect(failProvider.send).toHaveBeenCalledTimes(2);
    expect(failStub.state.notifications[0]?.status).toBe(NotificationStatus.FAILED);
    expect(failStub.state.notifications[0]?.retryCount).toBe(1);
    // Phone number must be scrubbed from stored error & ActivityLog
    expect(String(failStub.state.notifications[0]?.error)).not.toContain("9845018201");
    expect(failStub.state.activityLogs[0]?.action).toBe("Notification failed");
    expect(String(failStub.state.activityLogs[0]?.details)).not.toContain("9845018201");
  });

  it("enables weekly digest by default and respects opt-in/out digest runs", async () => {
    const stub = createNotificationPrismaStub();
    const defaults = await getNotificationSettings(stub.prisma);
    expect(defaults.weeklyDigest).toBe(true);

    const provider = new ConsoleProvider(() => {});
    const service = new NotificationService(stub.prisma, provider);
    const digest = await service.runWeeklyDigest(new Date("2026-12-15T06:00:00Z"));
    expect(digest).toEqual({ enabled: true, digestsSent: 1 });
    expect(stub.state.activityLogs.some((l) => l.action === "Reminder sent")).toBe(true);

    const disabledStub = createNotificationPrismaStub({ weeklyDigest: false });
    const disabledSvc = new NotificationService(disabledStub.prisma, provider);
    const disabledDigest = await disabledSvc.runWeeklyDigest(new Date("2026-12-15T06:00:00Z"));
    expect(disabledDigest).toEqual({ enabled: false, digestsSent: 0 });
  });

  it("verifies Meta and Twilio webhook signatures, updates delivery receipts, and honors STOP", async () => {
    const { prisma, state } = createNotificationPrismaStub();
    const provider = new ConsoleProvider(() => {});
    const service = new NotificationService(prisma, provider);
    const app = await buildApp({
      env: baseEnv,
      prisma,
      notificationProvider: provider,
      notificationService: service,
      checkDb: async () => ({ ok: true, latencyMs: 1 }),
    });
    apps.push(app);

    // Seed sent notification + queued notification
    const sentRes = await service.sendToEmployee({
      employeeId: "EMP-1",
      assetId: "SIM-0419",
      template: "due_reminder",
      now: new Date("2026-12-15T06:00:00Z"),
    });
    expect(sentRes.status).toBe("SENT");
    const msgId = (sentRes as { providerMessageId: string }).providerMessageId;

    // Meta GET verification challenge
    const badVerify = await app.inject({
      method: "GET",
      url: "/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1234",
    });
    expect(badVerify.statusCode).toBe(403);

    const goodVerify = await app.inject({
      method: "GET",
      url: "/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=unit-test-verify-token&hub.challenge=challenge_ok",
    });
    expect(goodVerify.statusCode).toBe(200);
    expect(goodVerify.body).toBe("challenge_ok");

    // Meta POST with invalid signature -> 401
    const metaBody = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [{ id: msgId, status: "delivered", timestamp: "1797318000" }],
              },
            },
          ],
        },
      ],
    });
    const invalidMeta = await app.inject({
      method: "POST",
      url: "/webhooks/whatsapp",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": "sha256=" + "0".repeat(64),
      },
      payload: metaBody,
    });
    expect(invalidMeta.statusCode).toBe(401);

    // Meta POST with valid signature -> marks DELIVERED
    const validMetaSig =
      "sha256=" + createHmac("sha256", baseEnv.WHATSAPP_APP_SECRET!).update(metaBody).digest("hex");
    const validMeta = await app.inject({
      method: "POST",
      url: "/webhooks/whatsapp",
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": validMetaSig,
      },
      payload: metaBody,
    });
    expect(validMeta.statusCode).toBe(200);
    expect(validMeta.json().statusUpdates).toBe(1);
    expect(state.notifications[0]?.status).toBe(NotificationStatus.DELIVERED);

    // Twilio POST with invalid signature -> 401
    const twilioParams = {
      MessageSid: msgId,
      MessageStatus: "failed",
      ErrorMessage: "User blocked business",
      From: "whatsapp:+919845018201",
      Body: "STOP",
    };
    const twilioForm = new URLSearchParams(twilioParams).toString();
    const invalidTwilio = await app.inject({
      method: "POST",
      url: "/webhooks/twilio",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-twilio-signature": "bad-signature",
      },
      payload: twilioForm,
    });
    expect(invalidTwilio.statusCode).toBe(401);

    // Twilio POST with valid signature -> marks FAILED & sets Employee.optedOut = true
    const validTwilioSig = computeTwilioSignature(
      "http://localhost:3001/webhooks/twilio",
      twilioParams,
      baseEnv.TWILIO_AUTH_TOKEN!,
    );
    const validTwilio = await app.inject({
      method: "POST",
      url: "/webhooks/twilio",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-twilio-signature": validTwilioSig,
      },
      payload: twilioForm,
    });
    expect(validTwilio.statusCode).toBe(200);
    expect(validTwilio.json()).toEqual({ ok: true, statusUpdates: 1, optOuts: 1 });
    expect(state.employees[0]?.optedOut).toBe(true);
    expect(state.notifications[0]?.status).toBe(NotificationStatus.FAILED);
    expect(state.activityLogs.some((l) => l.action === "Employee opted out")).toBe(true);
  });
});
