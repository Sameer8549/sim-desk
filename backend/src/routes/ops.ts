import { AssetStatus, BillStatus, NotificationStatus, type PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import type { MetricsRegistry } from "../lib/metrics.js";
import { makeRequireOperator } from "../lib/session-guard.js";

export interface OpsRouteDeps {
  prisma?: PrismaClient;
  metrics: MetricsRegistry;
}

async function queryFailedBossJobsCount(prisma: PrismaClient): Promise<number> {
  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ count: bigint | number | string }>>(
      "SELECT COUNT(*)::int AS count FROM pgboss.job WHERE state = 'failed'",
    );
    return Number(rows[0]?.count ?? 0);
  } catch {
    // pgboss schema is created on background worker startup; return 0 before worker runs
    return 0;
  }
}

/** Registers Prometheus-compatible /metrics and operator /ops/alerts routes. */
export async function registerOpsRoutes(app: FastifyInstance, deps: OpsRouteDeps): Promise<void> {
  const { prisma, metrics } = deps;

  app.get("/metrics", async (_request, reply) => {
    const lines: string[] = [
      "# HELP simdesk_process_uptime_seconds Process uptime in seconds",
      "# TYPE simdesk_process_uptime_seconds gauge",
      `simdesk_process_uptime_seconds ${Math.floor(process.uptime())}`,
      "# HELP simdesk_http_requests_total Total HTTP requests handled",
      "# TYPE simdesk_http_requests_total counter",
      `simdesk_http_requests_total ${metrics.httpRequestsTotal}`,
      "# HELP simdesk_http_errors_5xx_total Total HTTP 5xx responses",
      "# TYPE simdesk_http_errors_5xx_total counter",
      `simdesk_http_errors_5xx_total ${metrics.httpErrors5xxTotal}`,
      "# HELP simdesk_http_request_duration_ms_sum Sum of HTTP request durations in milliseconds",
      "# TYPE simdesk_http_request_duration_ms_sum counter",
      `simdesk_http_request_duration_ms_sum ${metrics.httpRequestDurationMsSum.toFixed(2)}`,
      "# HELP simdesk_http_request_duration_ms_count Count of HTTP request durations observed",
      "# TYPE simdesk_http_request_duration_ms_count counter",
      `simdesk_http_request_duration_ms_count ${metrics.httpRequestDurationMsCount}`,
      "# HELP simdesk_alert_dispatch_errors_total Failed webhook alert dispatches",
      "# TYPE simdesk_alert_dispatch_errors_total counter",
      `simdesk_alert_dispatch_errors_total ${metrics.alertDispatchErrorsTotal}`,
    ];

    if (prisma) {
      const [totalAssets, issuedAssets, failedNotifications, failedBills, failedJobs] =
        await Promise.all([
          typeof prisma.asset?.count === "function" ? prisma.asset.count() : Promise.resolve(0),
          typeof prisma.asset?.count === "function"
            ? prisma.asset.count({ where: { status: AssetStatus.ISSUED } })
            : Promise.resolve(0),
          typeof prisma.notification?.count === "function"
            ? prisma.notification.count({ where: { status: NotificationStatus.FAILED } })
            : Promise.resolve(0),
          typeof prisma.bill?.count === "function"
            ? prisma.bill.count({ where: { status: BillStatus.FAILED } })
            : Promise.resolve(0),
          typeof prisma.$queryRawUnsafe === "function"
            ? queryFailedBossJobsCount(prisma)
            : Promise.resolve(0),
        ]);

      lines.push(
        "# HELP simdesk_assets_total Total registered inventory assets",
        "# TYPE simdesk_assets_total gauge",
        `simdesk_assets_total ${totalAssets}`,
        "# HELP simdesk_assets_issued Currently issued inventory assets",
        "# TYPE simdesk_assets_issued gauge",
        `simdesk_assets_issued ${issuedAssets}`,
        "# HELP simdesk_notifications_failed_total Total failed outbound notifications",
        "# TYPE simdesk_notifications_failed_total gauge",
        `simdesk_notifications_failed_total ${failedNotifications}`,
        "# HELP simdesk_bills_failed_total Total failed bill parse jobs",
        "# TYPE simdesk_bills_failed_total gauge",
        `simdesk_bills_failed_total ${failedBills}`,
        "# HELP simdesk_jobs_failed_total Failed pg-boss background jobs",
        "# TYPE simdesk_jobs_failed_total gauge",
        `simdesk_jobs_failed_total ${failedJobs}`,
      );
    }

    reply.header("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
    return reply.status(200).send(`${lines.join("\n")}\n`);
  });

  if (prisma) {
    const requireOperator = makeRequireOperator(prisma);

    app.get(
      "/ops/alerts",
      {
        preHandler: [requireOperator],
      },
      async () => {
        const [failedNotifications, failedBills, failedJobs] = await Promise.all([
          typeof prisma.notification?.count === "function"
            ? prisma.notification.count({ where: { status: NotificationStatus.FAILED } })
            : Promise.resolve(0),
          typeof prisma.bill?.count === "function"
            ? prisma.bill.count({ where: { status: BillStatus.FAILED } })
            : Promise.resolve(0),
          typeof prisma.$queryRawUnsafe === "function"
            ? queryFailedBossJobsCount(prisma)
            : Promise.resolve(0),
        ]);

        const alerts: Array<{
          kind: string;
          severity: "warning" | "critical";
          count: number;
          message: string;
        }> = [];

        if (failedNotifications > 0) {
          alerts.push({
            kind: "failed_notification",
            severity: "warning",
            count: failedNotifications,
            message: `${failedNotifications} outbound notification(s) failed after retry.`,
          });
        }
        if (failedBills > 0) {
          alerts.push({
            kind: "failed_bill",
            severity: "warning",
            count: failedBills,
            message: `${failedBills} bill upload(s) failed parsing and require manual review.`,
          });
        }
        if (failedJobs > 0) {
          alerts.push({
            kind: "failed_job",
            severity: "critical",
            count: failedJobs,
            message: `${failedJobs} pg-boss background job(s) are in failed state.`,
          });
        }

        return {
          ok: alerts.length === 0,
          status: alerts.length === 0 ? "healthy" : "degraded",
          counts: {
            failedNotifications,
            failedBills,
            failedJobs,
          },
          alerts,
        };
      },
    );
  }
}
