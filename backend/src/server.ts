import type { FastifyBaseLogger } from "fastify";
import { buildApp } from "./app.js";
import { parseEnv } from "./config/env.js";
import { checkDatabaseHealth, createPrismaClient } from "./db/prisma.js";
import { startHandoverJobs } from "./jobs/handover-expiry.js";
import { HandoverEventBus } from "./lib/events.js";
import { dispatchOperationalAlert, MetricsRegistry } from "./lib/metrics.js";
import { createNotificationProvider } from "./notifications/providers.js";
import { NotificationService } from "./notifications/service.js";

async function main(): Promise<void> {
  const env = parseEnv();
  const prisma = createPrismaClient(env.DATABASE_URL);
  const eventBus = new HandoverEventBus();
  const metrics = new MetricsRegistry();
  const notificationProvider = createNotificationProvider(env);
  const loggerRef: { current?: FastifyBaseLogger } = {};
  const notificationService = new NotificationService(
    prisma,
    notificationProvider,
    env.QUIET_HOURS_TZ,
    async (info) => {
      await dispatchOperationalAlert(env, loggerRef.current, metrics, {
        kind: "failed_notification",
        severity: "warning",
        summary: `Notification template ${info.template} failed after retry`,
        count: 1,
        ts: new Date().toISOString(),
      });
    },
  );

  const app = await buildApp({
    env,
    prisma,
    eventBus,
    metrics,
    notificationProvider,
    notificationService,
    checkDb: () => checkDatabaseHealth(prisma),
  });
  loggerRef.current = app.log;

  let stopJobs: (() => Promise<void>) | null = null;
  if (env.ENABLE_JOBS !== "false") {
    const jobs = await startHandoverJobs(
      prisma,
      env.DATABASE_URL,
      eventBus,
      notificationService,
      env,
      { logger: app.log, metrics },
    );
    stopJobs = jobs.stop;
  }

  app.addHook("onClose", async () => {
    if (stopJobs) {
      await stopJobs();
    }
    await prisma.$disconnect();
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "Shutting down SIM Desk backend");
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, "Error during shutdown");
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ host: env.HOST, port: env.PORT });
}

main().catch((err) => {
  console.error("Failed to start SIM Desk backend:", err);
  process.exit(1);
});
