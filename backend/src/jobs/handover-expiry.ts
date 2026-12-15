import { HandoverState, type PrismaClient } from "@prisma/client";
import type { FastifyBaseLogger } from "fastify";
import { PgBoss } from "pg-boss";
import { processBillParsing } from "../bills/service.js";
import type { Env } from "../config/env.js";
import type { HandoverEventBus } from "../lib/events.js";
import { dispatchOperationalAlert, type MetricsRegistry } from "../lib/metrics.js";
import type { NotificationService } from "../notifications/service.js";
import { PARSE_BILL_QUEUE, type ParseBillJobPayload } from "./bills.js";
import { FLUSH_NOTIFICATIONS_QUEUE, WEEKLY_DIGEST_QUEUE } from "./notifications.js";
import { RETURN_LADDER_QUEUE, runReturnLadder } from "./return-ladder.js";

export const EXPIRE_HANDOVERS_QUEUE = "expire-handovers";

/**
 * Finds all open handovers whose expiresAt has passed and transitions them to EXPIRED,
 * emitting SSE notifications for each expired handover.
 */
export async function expireStaleHandovers(
  prisma: PrismaClient,
  eventBus?: HandoverEventBus,
): Promise<number> {
  const now = new Date();
  const stale = await prisma.handover.findMany({
    where: {
      state: { in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.FILLED] },
      expiresAt: { lte: now },
    },
    select: {
      id: true,
      token: true,
      assetId: true,
      kind: true,
      expiresAt: true,
      batchId: true,
    },
  });

  if (stale.length === 0) {
    return 0;
  }

  const ids = stale.map((h) => h.id);
  const batchIds = stale.map((h) => h.batchId).filter((id): id is string => Boolean(id));

  const updated = await prisma.$transaction(async (tx) => {
    const res = await tx.handover.updateMany({
      where: {
        id: { in: ids },
        state: { in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.FILLED] },
        expiresAt: { lte: now },
      },
      data: { state: HandoverState.EXPIRED },
    });

    if (batchIds.length > 0) {
      await tx.handoverBatch.updateMany({
        where: {
          id: { in: batchIds },
          state: { in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.FILLED] },
          expiresAt: { lte: now },
        },
        data: { state: HandoverState.EXPIRED },
      });

      await tx.handoverItem.updateMany({
        where: {
          batchId: { in: batchIds },
          state: { in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.FILLED] },
        },
        data: { state: HandoverState.EXPIRED },
      });
    }

    return res.count;
  });

  if (updated > 0 && eventBus) {
    for (const h of stale) {
      eventBus.emit({
        event: "handover.expired",
        token: h.token,
        assetId: h.assetId,
        kind: h.kind,
        state: HandoverState.EXPIRED,
        expiresAt: h.expiresAt.toISOString(),
      });
    }
  }

  return updated;
}

/** Starts the PostgreSQL-backed pg-boss job runner and schedules periodic handover expiry and daily return ladder. */
export async function startHandoverJobs(
  prisma: PrismaClient,
  databaseUrl: string,
  eventBus?: HandoverEventBus,
  notificationService?: NotificationService,
  env?: Pick<Env, "UPLOAD_DIR" | "ENABLE_BILL_OCR" | "ALERT_WEBHOOK_URL">,
  ops?: { logger?: FastifyBaseLogger; metrics?: MetricsRegistry },
): Promise<{ boss: PgBoss; stop: () => Promise<void> }> {
  const boss = new PgBoss(databaseUrl);
  boss.on("error", (err) => {
    void dispatchOperationalAlert(
      { ALERT_WEBHOOK_URL: env?.ALERT_WEBHOOK_URL },
      ops?.logger,
      ops?.metrics,
      {
        kind: "failed_job",
        severity: "critical",
        summary: `pg-boss worker error: ${err instanceof Error ? err.message : "unknown"}`,
        count: 1,
        ts: new Date().toISOString(),
      },
    );
  });

  const runSafely = async (queue: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      await dispatchOperationalAlert(
        { ALERT_WEBHOOK_URL: env?.ALERT_WEBHOOK_URL },
        ops?.logger,
        ops?.metrics,
        {
          kind: "failed_job",
          severity: "critical",
          summary: `Background job ${queue} failed`,
          count: 1,
          ts: new Date().toISOString(),
        },
      );
      throw err;
    }
  };

  await boss.start();
  await boss.createQueue(EXPIRE_HANDOVERS_QUEUE);
  await boss.work(EXPIRE_HANDOVERS_QUEUE, async () => {
    await runSafely(EXPIRE_HANDOVERS_QUEUE, async () => {
      await expireStaleHandovers(prisma, eventBus);
    });
  });
  await boss.schedule(EXPIRE_HANDOVERS_QUEUE, "* * * * *");

  await boss.createQueue(RETURN_LADDER_QUEUE);
  await boss.work(RETURN_LADDER_QUEUE, async () => {
    await runSafely(RETURN_LADDER_QUEUE, async () => {
      await runReturnLadder(prisma, new Date(), notificationService);
    });
  });
  await boss.schedule(RETURN_LADDER_QUEUE, "0 8 * * *");

  if (notificationService) {
    await boss.createQueue(FLUSH_NOTIFICATIONS_QUEUE);
    await boss.work(FLUSH_NOTIFICATIONS_QUEUE, async () => {
      await runSafely(FLUSH_NOTIFICATIONS_QUEUE, async () => {
        await notificationService.flushQueuedNotifications();
      });
    });
    await boss.schedule(FLUSH_NOTIFICATIONS_QUEUE, "*/15 * * * *");

    await boss.createQueue(WEEKLY_DIGEST_QUEUE);
    await boss.work(WEEKLY_DIGEST_QUEUE, async () => {
      await runSafely(WEEKLY_DIGEST_QUEUE, async () => {
        await notificationService.runWeeklyDigest();
      });
    });
    await boss.schedule(WEEKLY_DIGEST_QUEUE, "0 9 * * 1");
  }

  if (env) {
    await boss.createQueue(PARSE_BILL_QUEUE);
    await boss.work<ParseBillJobPayload>(PARSE_BILL_QUEUE, async (jobs) => {
      await runSafely(PARSE_BILL_QUEUE, async () => {
        for (const job of jobs) {
          if (!job.data?.billId) continue;
          await processBillParsing(prisma, job.data.billId, {
            uploadDir: env.UPLOAD_DIR,
            enableOcr: env.ENABLE_BILL_OCR === "true",
            actor: job.data.actor ?? "Worker",
          });
        }
      });
    });
  }

  return {
    boss,
    stop: async () => {
      await boss.stop();
    },
  };
}
