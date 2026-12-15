import {
  AssetStatus,
  NotificationChannel,
  NotificationStatus,
  type Prisma,
  type PrismaClient,
} from "@prisma/client";
import { z } from "zod";
import { computeLadderStatus, DAY_MS, getLadderSettings } from "../lib/ladder.js";
import type { NotificationProvider } from "./providers.js";
import {
  renderNotificationTemplate,
  resolveNotificationTemplate,
  type NotificationTemplateName,
  type NotificationTemplateParams,
} from "./templates.js";

export const NOTIFICATION_SETTINGS_KEY = "notifications";

export const notificationSettingsSchema = z
  .object({
    weeklyDigest: z.boolean().default(true),
    quietHoursEnabled: z.boolean().default(true),
    quietHoursStart: z.number().int().min(0).max(23).default(21),
    quietHoursEnd: z.number().int().min(0).max(23).default(9),
    timeZone: z.string().min(1).default("Asia/Kolkata"),
  })
  .refine((s) => s.quietHoursStart !== s.quietHoursEnd, {
    message: "Quiet hours start and end must differ",
  });

export type NotificationSettings = z.infer<typeof notificationSettingsSchema>;

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  weeklyDigest: true,
  quietHoursEnabled: true,
  quietHoursStart: 21,
  quietHoursEnd: 9,
  timeZone: "Asia/Kolkata",
};

/** Reads notification & weekly digest settings from Setting table, falling back to defaults. */
export async function getNotificationSettings(
  prisma: PrismaClient,
  defaultTimeZone = "Asia/Kolkata",
): Promise<NotificationSettings> {
  const row = await prisma.setting.findUnique({ where: { key: NOTIFICATION_SETTINGS_KEY } });
  const parsed = notificationSettingsSchema.safeParse(row?.value);
  if (parsed.success) {
    return parsed.data;
  }
  return {
    ...DEFAULT_NOTIFICATION_SETTINGS,
    timeZone: defaultTimeZone || DEFAULT_NOTIFICATION_SETTINGS.timeZone,
  };
}

function getZonedDateParts(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = fmt.formatToParts(date);
  const map = new Map(parts.map((p) => [p.type, p.value]));
  const rawHour = Number(map.get("hour") ?? "0");
  return {
    year: Number(map.get("year") ?? "1970"),
    month: Number(map.get("month") ?? "1"),
    day: Number(map.get("day") ?? "1"),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(map.get("minute") ?? "0"),
    second: Number(map.get("second") ?? "0"),
  };
}

/** Returns true when local wall-clock time in `timeZone` falls inside quiet hours (default 21:00 to 09:00). */
export function isQuietHours(
  date: Date,
  timeZone = "Asia/Kolkata",
  startHour = 21,
  endHour = 9,
): boolean {
  const { hour } = getZonedDateParts(date, timeZone);
  if (startHour > endHour) {
    return hour >= startHour || hour < endHour;
  }
  return hour >= startHour && hour < endHour;
}

/** Computes the next morning `endHour:00:00` timestamp in `timeZone` after `date`. */
export function getNextMorningWindow(
  date: Date,
  timeZone = "Asia/Kolkata",
  startHour = 21,
  endHour = 9,
): Date {
  const zoned = getZonedDateParts(date, timeZone);
  // Start from current minute rounded to hour, step forward hour-by-hour (max 36h) to exact zoned hour === endHour
  const baseMs = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
    date.getUTCHours(),
    0,
    0,
    0,
  );
  // Step in 15-minute increments to support half-hour offsets like Asia/Kolkata (+05:30)
  const needsNextDay = startHour > endHour && zoned.hour >= startHour;
  const startStep = needsNextDay ? 1 : 0;
  for (let i = startStep; i <= 48 * 4; i++) {
    const candidate = new Date(baseMs + i * 15 * 60_000);
    if (candidate.getTime() <= date.getTime()) continue;
    const p = getZonedDateParts(candidate, timeZone);
    if (p.hour === endHour && p.minute === 0) {
      return candidate;
    }
  }
  return new Date(date.getTime() + 12 * 3600_000);
}

function sanitizeErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/\+?\d{10,15}/g, "[REDACTED]").slice(0, 240);
}

export interface SendEmployeeNotificationInput {
  employeeId: string;
  assetId?: string;
  template: string;
  params?: NotificationTemplateParams;
  actor?: string;
  now?: Date;
}

export type SendEmployeeNotificationOutcome =
  | { status: "SENT"; notificationId: string; providerMessageId: string }
  | { status: "QUEUED"; notificationId: string; scheduledFor: Date }
  | { status: "OPTED_OUT"; notificationId: null }
  | { status: "FAILED"; notificationId: string; error: string };

export class NotificationRuleError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

export class NotificationService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly provider: NotificationProvider,
    private readonly defaultTimeZone = "Asia/Kolkata",
    private readonly onNotificationFailed?: (info: {
      template: string;
      error: string;
    }) => void | Promise<void>,
  ) {}

  /**
   * Sends or queues a WhatsApp notification strictly to the asset holder's own mobile number.
   * Honors `Employee.optedOut`, holds delivery during quiet hours (9 PM - 9 AM), retries once on error,
   * and writes `"Reminder sent"` (or `"Notification failed"`) to `ActivityLog`.
   */
  async sendToEmployee(
    input: SendEmployeeNotificationInput,
  ): Promise<SendEmployeeNotificationOutcome> {
    const now = input.now ?? new Date();
    const canonicalTemplate = resolveNotificationTemplate(input.template);
    const params: NotificationTemplateParams = {
      assetId: input.assetId,
      ...(input.params ?? {}),
    };
    renderNotificationTemplate(canonicalTemplate, params);

    const employee = await this.prisma.employee.findUnique({
      where: { id: input.employeeId },
      select: { id: true, name: true, mobile: true, optedOut: true },
    });

    if (!employee) {
      throw new NotificationRuleError(404, "Target employee not found");
    }

    if (input.assetId) {
      const asset = await this.prisma.asset.findUnique({
        where: { id: input.assetId },
        select: { id: true, holderId: true },
      });
      if (!asset) {
        throw new NotificationRuleError(404, "Asset not found");
      }
      if (asset.holderId && asset.holderId !== employee.id) {
        throw new NotificationRuleError(
          403,
          "Notifications can only be sent to the current holder's own number",
        );
      }
    }

    if (employee.optedOut) {
      return { status: "OPTED_OUT", notificationId: null };
    }

    const settings = await getNotificationSettings(this.prisma, this.defaultTimeZone);

    const created = await this.prisma.notification.create({
      data: {
        employeeId: employee.id,
        assetId: input.assetId ?? null,
        channel: NotificationChannel.WHATSAPP,
        provider: this.provider.name,
        template: canonicalTemplate,
        payload: params as unknown as Prisma.InputJsonValue,
        status: NotificationStatus.QUEUED,
      },
    });

    if (
      settings.quietHoursEnabled &&
      isQuietHours(now, settings.timeZone, settings.quietHoursStart, settings.quietHoursEnd)
    ) {
      const scheduledFor = getNextMorningWindow(
        now,
        settings.timeZone,
        settings.quietHoursStart,
        settings.quietHoursEnd,
      );
      await this.prisma.notification.update({
        where: { id: created.id },
        data: { scheduledFor },
      });
      return { status: "QUEUED", notificationId: created.id, scheduledFor };
    }

    return this.dispatchWithRetry({
      notificationId: created.id,
      to: employee.mobile,
      employeeName: employee.name,
      assetId: input.assetId ?? null,
      template: canonicalTemplate,
      params,
      actor: input.actor ?? "System",
      now,
    });
  }

  private async dispatchWithRetry(args: {
    notificationId: string;
    to: string;
    employeeName: string;
    assetId: string | null;
    template: NotificationTemplateName;
    params: NotificationTemplateParams;
    actor: string;
    now: Date;
  }): Promise<SendEmployeeNotificationOutcome> {
    let retryCount = 0;
    let lastError: unknown = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = await this.provider.send(args.to, args.template, args.params);
        await this.prisma.$transaction(async (tx) => {
          await tx.notification.update({
            where: { id: args.notificationId },
            data: {
              status: NotificationStatus.SENT,
              provider: result.provider,
              providerMessageId: result.providerMessageId,
              retryCount,
              scheduledFor: null,
              sentAt: args.now,
              error: null,
            },
          });

          await tx.activityLog.create({
            data: {
              action: "Reminder sent",
              assetId: args.assetId,
              assetRef: args.assetId ?? "—",
              details: `WhatsApp notification (${args.template}) sent to ${args.employeeName}${args.assetId ? ` (${args.assetId})` : ""}`,
              actor: args.actor,
            },
          });
        });

        return {
          status: "SENT",
          notificationId: args.notificationId,
          providerMessageId: result.providerMessageId,
        };
      } catch (err) {
        lastError = err;
        if (attempt === 0) {
          retryCount = 1;
          await this.prisma.notification.update({
            where: { id: args.notificationId },
            data: { retryCount: 1 },
          });
        }
      }
    }

    const sanitized = sanitizeErrorMessage(lastError);
    await this.prisma.$transaction(async (tx) => {
      await tx.notification.update({
        where: { id: args.notificationId },
        data: {
          status: NotificationStatus.FAILED,
          retryCount: 1,
          failedAt: args.now,
          error: sanitized,
        },
      });

      await tx.activityLog.create({
        data: {
          action: "Notification failed",
          assetId: args.assetId,
          assetRef: args.assetId ?? "—",
          details: `WhatsApp notification (${args.template}) failed after 1 retry: ${sanitized}`,
          actor: args.actor,
        },
      });
    });

    if (this.onNotificationFailed) {
      await Promise.resolve(
        this.onNotificationFailed({ template: args.template, error: sanitized }),
      ).catch(() => undefined);
    }

    return {
      status: "FAILED",
      notificationId: args.notificationId,
      error: sanitized,
    };
  }

  /** Dispatches QUEUED notifications whose quiet-hours hold window (`scheduledFor`) has elapsed. */
  async flushQueuedNotifications(now: Date = new Date()): Promise<{
    checked: number;
    sent: number;
    failed: number;
    skippedOptedOut: number;
  }> {
    const settings = await getNotificationSettings(this.prisma, this.defaultTimeZone);
    if (
      settings.quietHoursEnabled &&
      isQuietHours(now, settings.timeZone, settings.quietHoursStart, settings.quietHoursEnd)
    ) {
      return { checked: 0, sent: 0, failed: 0, skippedOptedOut: 0 };
    }

    const queued = await this.prisma.notification.findMany({
      where: {
        status: NotificationStatus.QUEUED,
        OR: [{ scheduledFor: null }, { scheduledFor: { lte: now } }],
      },
      include: {
        employee: { select: { id: true, name: true, mobile: true, optedOut: true } },
      },
      orderBy: { createdAt: "asc" },
      take: 100,
    });

    let sent = 0;
    let failed = 0;
    let skippedOptedOut = 0;

    for (const item of queued) {
      if (!item.employee || item.employee.optedOut) {
        await this.prisma.notification.update({
          where: { id: item.id },
          data: {
            status: NotificationStatus.FAILED,
            failedAt: now,
            error: item.employee ? "Employee opted out (STOP)" : "Missing recipient",
          },
        });
        skippedOptedOut += 1;
        continue;
      }

      const canonicalTemplate = resolveNotificationTemplate(item.template);
      const params = (item.payload ?? {}) as NotificationTemplateParams;
      const outcome = await this.dispatchWithRetry({
        notificationId: item.id,
        to: item.employee.mobile,
        employeeName: item.employee.name,
        assetId: item.assetId,
        template: canonicalTemplate,
        params,
        actor: "System",
        now,
      });

      if (outcome.status === "SENT") sent += 1;
      else if (outcome.status === "FAILED") failed += 1;
    }

    return { checked: queued.length, sent, failed, skippedOptedOut };
  }

  /** Sends weekly digest reminders (enabled by default) for overdue held assets. */
  async runWeeklyDigest(now: Date = new Date()): Promise<{
    enabled: boolean;
    digestsSent: number;
  }> {
    const settings = await getNotificationSettings(this.prisma, this.defaultTimeZone);
    if (!settings.weeklyDigest) {
      return { enabled: false, digestsSent: 0 };
    }

    const ladderSettings = await getLadderSettings(this.prisma);
    const overdueAssets = await this.prisma.asset.findMany({
      where: {
        status: AssetStatus.ISSUED,
        dueDate: { lt: now },
        holderId: { not: null },
      },
      include: {
        holder: { select: { id: true, name: true, mobile: true, optedOut: true } },
      },
    });

    let digestsSent = 0;
    const byEmployee = new Map<
      string,
      { employeeName: string; assetIds: string[]; oldestDue: Date }
    >();

    for (const asset of overdueAssets) {
      if (!asset.holder || asset.holder.optedOut || !asset.dueDate) continue;
      const status = computeLadderStatus(asset.dueDate, now, ladderSettings);
      if (status === "On time" || status === "Due soon") continue;
      const existing = byEmployee.get(asset.holder.id);
      if (!existing) {
        byEmployee.set(asset.holder.id, {
          employeeName: asset.holder.name,
          assetIds: [asset.id],
          oldestDue: asset.dueDate,
        });
      } else {
        existing.assetIds.push(asset.id);
        if (asset.dueDate.getTime() < existing.oldestDue.getTime()) {
          existing.oldestDue = asset.dueDate;
        }
      }
    }

    for (const [employeeId, info] of byEmployee.entries()) {
      const daysOverdue = Math.max(
        1,
        Math.floor((now.getTime() - info.oldestDue.getTime()) / DAY_MS),
      );
      const outcome = await this.sendToEmployee({
        employeeId,
        assetId: info.assetIds[0],
        template:
          daysOverdue >= ladderSettings.unreturnedDays
            ? "overdue_14d"
            : daysOverdue >= ladderSettings.notRespondingDays
              ? "overdue_7d"
              : daysOverdue >= ladderSettings.secondReminderDays
                ? "overdue_3d"
                : "due_reminder",
        params: {
          assetId: info.assetIds.join(", "),
          dueDate: info.oldestDue.toISOString().slice(0, 10),
        },
        actor: "Weekly digest",
        now,
      });
      if (outcome.status === "SENT" || outcome.status === "QUEUED") {
        digestsSent += 1;
      }
    }

    return { enabled: true, digestsSent };
  }

  /** Applies a verified provider delivery receipt status update by providerMessageId. */
  async applyDeliveryReceipt(input: {
    providerMessageId: string;
    status: "SENT" | "DELIVERED" | "FAILED";
    error?: string;
    timestamp?: Date;
  }): Promise<boolean> {
    const existing = await this.prisma.notification.findUnique({
      where: { providerMessageId: input.providerMessageId },
      select: { id: true, assetId: true, template: true },
    });

    if (!existing) {
      return false;
    }

    const at = input.timestamp ?? new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.notification.update({
        where: { id: existing.id },
        data: {
          status:
            input.status === "DELIVERED"
              ? NotificationStatus.DELIVERED
              : input.status === "FAILED"
                ? NotificationStatus.FAILED
                : NotificationStatus.SENT,
          ...(input.status === "DELIVERED" ? { deliveredAt: at } : {}),
          ...(input.status === "FAILED"
            ? {
                failedAt: at,
                error: input.error ? sanitizeErrorMessage(input.error) : "Delivery failed",
              }
            : {}),
        },
      });

      if (input.status === "FAILED") {
        await tx.activityLog.create({
          data: {
            action: "Notification failed",
            assetId: existing.assetId,
            assetRef: existing.assetId ?? "—",
            details: `Provider reported delivery failure for ${existing.template}: ${sanitizeErrorMessage(input.error ?? "Delivery failed")}`,
            actor: "Webhook",
          },
        });
      }
    });

    return true;
  }

  /** Honors inbound STOP command by setting Employee.optedOut = true and cancelling queued sends. */
  async handleStopOptOut(rawSenderPhone: string): Promise<number> {
    const digits = rawSenderPhone.replace(/\D/g, "");
    const tail10 = digits.length >= 10 ? digits.slice(-10) : digits;
    if (!tail10) return 0;

    const matches = await this.prisma.employee.findMany({
      where: {
        OR: [{ mobile: tail10 }, { mobile: rawSenderPhone }, { mobile: `+91${tail10}` }],
      },
      select: { id: true, name: true, optedOut: true },
    });

    if (matches.length === 0) return 0;

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      for (const emp of matches) {
        if (!emp.optedOut) {
          await tx.employee.update({
            where: { id: emp.id },
            data: { optedOut: true },
          });
        }
        await tx.notification.updateMany({
          where: { employeeId: emp.id, status: NotificationStatus.QUEUED },
          data: {
            status: NotificationStatus.FAILED,
            failedAt: now,
            error: "Employee opted out (STOP)",
          },
        });
        await tx.activityLog.create({
          data: {
            action: "Employee opted out",
            assetRef: "—",
            details: `${emp.name} opted out of WhatsApp reminders (STOP received)`,
            actor: emp.name,
          },
        });
      }
    });

    return matches.length;
  }
}
