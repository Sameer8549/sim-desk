import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Env } from "../config/env.js";
import type { NotificationService } from "../notifications/service.js";

declare module "fastify" {
  interface FastifyRequest {
    rawBody?: Buffer;
  }
}

/** Verifies Meta WhatsApp `X-Hub-Signature-256` HMAC-SHA256 header against exact raw bytes. */
export function verifyMetaWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  appSecret: string,
): boolean {
  if (!signatureHeader || !appSecret || !signatureHeader.startsWith("sha256=")) {
    return false;
  }
  const provided = Buffer.from(signatureHeader, "utf8");
  const expectedDigest = createHmac("sha256", appSecret).update(rawBody).digest("hex");
  const expected = Buffer.from(`sha256=${expectedDigest}`, "utf8");
  if (provided.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(provided, expected);
}

/** Computes Twilio `X-Twilio-Signature` (base64 HMAC-SHA1 of full URL + sorted POST params). */
export function computeTwilioSignature(
  url: string,
  params: Record<string, string>,
  authToken: string,
): string {
  const keys = Object.keys(params).sort();
  let data = url;
  for (const key of keys) {
    data += key + (params[key] ?? "");
  }
  return createHmac("sha1", authToken).update(data, "utf8").digest("base64");
}

/** Constant-time verification of Twilio `X-Twilio-Signature`. */
export function verifyTwilioWebhookSignature(
  url: string,
  params: Record<string, string>,
  signatureHeader: string | undefined,
  authToken: string,
): boolean {
  if (!signatureHeader || !authToken) {
    return false;
  }
  const expected = computeTwilioSignature(url, params, authToken);
  const a = Buffer.from(signatureHeader, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

function isStopKeyword(text: string | undefined): boolean {
  if (!text) return false;
  return text.trim().toUpperCase() === "STOP";
}

function resolveTwilioRequestUrl(request: FastifyRequest, env: Env): string {
  if (env.WEBHOOK_BASE_URL) {
    const base = env.WEBHOOK_BASE_URL.replace(/\/$/, "");
    return `${base}${request.url}`;
  }
  const proto =
    (typeof request.headers["x-forwarded-proto"] === "string"
      ? request.headers["x-forwarded-proto"]
      : undefined) ?? "http";
  const host =
    (typeof request.headers["x-forwarded-host"] === "string"
      ? request.headers["x-forwarded-host"]
      : request.headers.host) ?? "localhost:3001";
  return `${proto}://${host}${request.url}`;
}

interface MetaWebhookPayload {
  entry?: Array<{
    changes?: Array<{
      value?: {
        statuses?: Array<{
          id?: string;
          status?: string;
          timestamp?: string;
          errors?: Array<{ message?: string; title?: string; code?: number }>;
        }>;
        messages?: Array<{
          from?: string;
          type?: string;
          text?: { body?: string };
        }>;
      };
    }>;
  }>;
}

/** Registers Meta WhatsApp Cloud API and Twilio delivery-receipt / STOP webhooks. */
export async function registerWebhookRoutes(
  app: FastifyInstance,
  deps: { env: Env; notificationService: NotificationService },
): Promise<void> {
  const { env, notificationService } = deps;

  await app.register(async (scope) => {
    scope.addContentTypeParser(
      "application/json",
      { parseAs: "buffer" },
      (req, body: Buffer, done) => {
        req.rawBody = body;
        try {
          const parsed = body.length > 0 ? JSON.parse(body.toString("utf8")) : {};
          done(null, parsed);
        } catch (err) {
          done(err as Error, undefined);
        }
      },
    );

    scope.addContentTypeParser(
      "application/x-www-form-urlencoded",
      { parseAs: "string" },
      (_req, body: string, done) => {
        const params = new URLSearchParams(body);
        const obj: Record<string, string> = {};
        for (const [k, v] of params.entries()) {
          obj[k] = v;
        }
        done(null, obj);
      },
    );

    // Meta WhatsApp webhook subscription challenge
    scope.get("/webhooks/whatsapp", async (request, reply) => {
      const q = request.query as Record<string, string | undefined>;
      const mode = q["hub.mode"];
      const token = q["hub.verify_token"];
      const challenge = q["hub.challenge"];
      const expectedToken = env.WHATSAPP_VERIFY_TOKEN;

      if (mode === "subscribe" && expectedToken && token && challenge) {
        const a = Buffer.from(token, "utf8");
        const b = Buffer.from(expectedToken, "utf8");
        if (a.length === b.length && timingSafeEqual(a, b)) {
          return reply.type("text/plain").status(200).send(challenge);
        }
      }
      return reply.status(403).send({ error: "Webhook verification failed" });
    });

    // Meta WhatsApp Cloud API delivery receipts + inbound STOP
    scope.post("/webhooks/whatsapp", async (request, reply) => {
      const appSecret = env.WHATSAPP_APP_SECRET;
      if (!appSecret) {
        return reply.status(503).send({ error: "WHATSAPP_APP_SECRET is not configured" });
      }
      const sig = request.headers["x-hub-signature-256"];
      const signatureHeader = typeof sig === "string" ? sig : undefined;
      const rawBody = request.rawBody ?? Buffer.from(JSON.stringify(request.body ?? {}), "utf8");

      if (!verifyMetaWebhookSignature(rawBody, signatureHeader, appSecret)) {
        return reply.status(401).send({ error: "Invalid webhook signature" });
      }

      const payload = (request.body ?? {}) as MetaWebhookPayload;
      let statusUpdates = 0;
      let optOuts = 0;

      for (const entry of payload.entry ?? []) {
        for (const change of entry.changes ?? []) {
          const val = change.value;
          if (!val) continue;

          for (const st of val.statuses ?? []) {
            if (!st.id || !st.status) continue;
            const normalized = st.status.toLowerCase();
            if (normalized === "sent" || normalized === "delivered" || normalized === "failed") {
              const mapped =
                normalized === "delivered"
                  ? "DELIVERED"
                  : normalized === "failed"
                    ? "FAILED"
                    : "SENT";
              const errorMsg = st.errors?.[0]?.message ?? st.errors?.[0]?.title;
              const ts =
                st.timestamp && /^\d+$/.test(st.timestamp)
                  ? new Date(Number(st.timestamp) * 1000)
                  : new Date();
              const updated = await notificationService.applyDeliveryReceipt({
                providerMessageId: st.id,
                status: mapped,
                error: errorMsg,
                timestamp: ts,
              });
              if (updated) statusUpdates += 1;
            }
          }

          for (const msg of val.messages ?? []) {
            if (msg.from && isStopKeyword(msg.text?.body)) {
              optOuts += await notificationService.handleStopOptOut(msg.from);
            }
          }
        }
      }

      return reply.status(200).send({ ok: true, statusUpdates, optOuts });
    });

    // Twilio WhatsApp delivery status + inbound STOP webhook
    scope.post("/webhooks/twilio", async (request, reply) => {
      const authToken = env.TWILIO_AUTH_TOKEN;
      if (!authToken) {
        return reply.status(503).send({ error: "TWILIO_AUTH_TOKEN is not configured" });
      }

      const params = (request.body ?? {}) as Record<string, string>;
      const sig = request.headers["x-twilio-signature"];
      const signatureHeader = typeof sig === "string" ? sig : undefined;
      const fullUrl = resolveTwilioRequestUrl(request, env);

      if (!verifyTwilioWebhookSignature(fullUrl, params, signatureHeader, authToken)) {
        return reply.status(401).send({ error: "Invalid webhook signature" });
      }

      let statusUpdates = 0;
      let optOuts = 0;

      const messageSid = params.MessageSid || params.SmsSid;
      const messageStatus = (params.MessageStatus || params.SmsStatus || "").toLowerCase();
      if (messageSid && messageStatus) {
        if (messageStatus === "sent") {
          if (
            await notificationService.applyDeliveryReceipt({
              providerMessageId: messageSid,
              status: "SENT",
            })
          ) {
            statusUpdates += 1;
          }
        } else if (messageStatus === "delivered" || messageStatus === "read") {
          if (
            await notificationService.applyDeliveryReceipt({
              providerMessageId: messageSid,
              status: "DELIVERED",
            })
          ) {
            statusUpdates += 1;
          }
        } else if (messageStatus === "failed" || messageStatus === "undelivered") {
          if (
            await notificationService.applyDeliveryReceipt({
              providerMessageId: messageSid,
              status: "FAILED",
              error: params.ErrorMessage || params.ErrorCode || messageStatus,
            })
          ) {
            statusUpdates += 1;
          }
        }
      }

      const from = params.From?.replace(/^whatsapp:/i, "");
      if (from && isStopKeyword(params.Body)) {
        optOuts += await notificationService.handleStopOptOut(from);
      }

      return reply.status(200).send({ ok: true, statusUpdates, optOuts });
    });
  });
}
