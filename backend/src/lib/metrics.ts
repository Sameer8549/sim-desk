import type { FastifyBaseLogger } from "fastify";
import type { Env } from "../config/env.js";

/** Lightweight in-process counters exposed at GET /metrics for Prometheus scraping. */
export class MetricsRegistry {
  httpRequestsTotal = 0;
  httpErrors5xxTotal = 0;
  httpRequestDurationMsSum = 0;
  httpRequestDurationMsCount = 0;
  alertDispatchErrorsTotal = 0;

  recordRequest(statusCode: number, durationMs: number): void {
    this.httpRequestsTotal += 1;
    if (statusCode >= 500) {
      this.httpErrors5xxTotal += 1;
    }
    if (Number.isFinite(durationMs) && durationMs >= 0) {
      this.httpRequestDurationMsSum += durationMs;
      this.httpRequestDurationMsCount += 1;
    }
  }
}

export interface OperationalAlertPayload {
  kind: "failed_job" | "failed_notification" | "failed_bill";
  severity: "warning" | "critical";
  summary: string;
  count: number;
  ts: string;
}

/**
 * Logs structured operational alerts without personal data and optionally posts
 * to ALERT_WEBHOOK_URL when configured.
 */
export async function dispatchOperationalAlert(
  env: Pick<Env, "ALERT_WEBHOOK_URL">,
  logger: FastifyBaseLogger | undefined,
  metrics: MetricsRegistry | undefined,
  payload: OperationalAlertPayload,
): Promise<void> {
  logger?.error({ opsAlert: payload }, `Operational alert: ${payload.summary}`);

  if (!env.ALERT_WEBHOOK_URL) {
    return;
  }

  try {
    const res = await fetch(env.ALERT_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok && metrics) {
      metrics.alertDispatchErrorsTotal += 1;
    }
  } catch {
    if (metrics) {
      metrics.alertDispatchErrorsTotal += 1;
    }
  }
}
