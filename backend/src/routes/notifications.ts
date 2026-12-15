import type { PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Env } from "../config/env.js";
import { makeRequireOperator, requireCsrf } from "../lib/session-guard.js";
import {
  getNotificationSettings,
  NOTIFICATION_SETTINGS_KEY,
  NotificationRuleError,
  notificationSettingsSchema,
  type NotificationService,
} from "../notifications/service.js";
import { NOTIFICATION_TEMPLATES } from "../notifications/templates.js";

const sendNotificationBodySchema = z.object({
  employeeId: z.string().trim().min(1).max(64),
  assetId: z.string().trim().min(1).max(64).optional(),
  template: z.enum(NOTIFICATION_TEMPLATES),
  params: z
    .object({
      assetId: z.string().trim().max(64).optional(),
      itemLabel: z.string().trim().max(80).optional(),
      code: z.string().trim().max(24).optional(),
      link: z.string().trim().max(200).optional(),
      dueDate: z.string().trim().max(40).optional(),
      expiresMinutes: z.number().int().min(1).max(1440).optional(),
      condition: z.string().trim().max(40).optional(),
      kind: z.string().trim().max(40).optional(),
      note: z.string().trim().max(120).optional(),
    })
    .optional(),
});

/** Registers operator notification inspection, manual dispatch, and settings endpoints. */
export async function registerNotificationRoutes(
  app: FastifyInstance,
  deps: { prisma: PrismaClient; env: Env; notificationService: NotificationService },
): Promise<void> {
  const { prisma, env, notificationService } = deps;
  const requireOperator = makeRequireOperator(prisma);

  app.get(
    "/notifications",
    {
      preHandler: [requireOperator],
    },
    async () => {
      const rows = await prisma.notification.findMany({
        include: {
          employee: {
            select: {
              id: true,
              name: true,
              employeeId: true,
              department: true,
              optedOut: true,
            },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      });

      return {
        notifications: rows.map((row) => ({
          id: row.id,
          employeeId: row.employeeId,
          employee: row.employee,
          assetId: row.assetId,
          channel: row.channel,
          provider: row.provider,
          providerMessageId: row.providerMessageId,
          template: row.template,
          status: row.status,
          retryCount: row.retryCount,
          scheduledFor: row.scheduledFor?.toISOString() ?? null,
          error: row.error,
          sentAt: row.sentAt?.toISOString() ?? null,
          deliveredAt: row.deliveredAt?.toISOString() ?? null,
          failedAt: row.failedAt?.toISOString() ?? null,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    },
  );

  app.post(
    "/notifications/send",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const body = sendNotificationBodySchema.parse(request.body);
      const operator = request.operator!;

      try {
        const outcome = await notificationService.sendToEmployee({
          employeeId: body.employeeId,
          assetId: body.assetId,
          template: body.template,
          params: body.params,
          actor: operator.name,
        });
        return reply.status(200).send({ ok: true, outcome });
      } catch (err) {
        if (err instanceof NotificationRuleError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  app.get(
    "/settings/notifications",
    {
      preHandler: [requireOperator],
    },
    async () => {
      const settings = await getNotificationSettings(prisma, env.QUIET_HOURS_TZ);
      return { settings, provider: env.NOTIFY_PROVIDER };
    },
  );

  app.put(
    "/settings/notifications",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request) => {
      const settings = notificationSettingsSchema.parse(request.body);
      const operator = request.operator!;

      await prisma.$transaction(async (tx) => {
        await tx.setting.upsert({
          where: { key: NOTIFICATION_SETTINGS_KEY },
          update: { value: settings },
          create: { key: NOTIFICATION_SETTINGS_KEY, value: settings },
        });

        await tx.activityLog.create({
          data: {
            action: "Settings updated",
            assetRef: "—",
            details: `Notification settings updated (weeklyDigest=${settings.weeklyDigest}, quietHours=${settings.quietHoursStart}:00-${settings.quietHoursEnd}:00 ${settings.timeZone})`,
            actor: operator.name,
          },
        });
      });

      return { ok: true, settings };
    },
  );
}
