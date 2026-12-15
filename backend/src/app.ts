import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import type { PrismaClient } from "@prisma/client";
import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import type { Writable } from "node:stream";
import { ZodError } from "zod";
import type { Env } from "./config/env.js";
import type { DbHealthResult } from "./db/prisma.js";
import type { OcrExtractFn } from "./bills/parser.js";
import { HandoverEventBus } from "./lib/events.js";
import { MetricsRegistry } from "./lib/metrics.js";
import { generateOpenApiDocument } from "./openapi/registry.js";
import {
  createNotificationProvider,
  type NotificationProvider,
} from "./notifications/providers.js";
import { NotificationService } from "./notifications/service.js";
import { registerActivityRoutes } from "./routes/activity.js";
import { registerAnalyticsRoutes } from "./routes/analytics.js";
import { registerAssetRoutes } from "./routes/assets.js";
import { registerAuthRoutes, type PasswordResetLinkPayload } from "./routes/auth.js";
import { registerBillRoutes } from "./routes/bills.js";
import { registerEmployeeRoutes } from "./routes/employees.js";
import { registerHandoverAuthRoutes } from "./routes/handovers-auth.js";
import { registerHandoverRoutes } from "./routes/handovers.js";
import { registerHealthRoutes } from "./routes/health.js";
import { registerNotificationRoutes } from "./routes/notifications.js";
import { registerOpsRoutes } from "./routes/ops.js";
import { registerPrivacyRoutes } from "./routes/privacy.js";
import { registerPublicEmployeeRoutes } from "./routes/public-employee.js";
import { registerQrResolverRoutes } from "./routes/qr-resolver.js";
import { registerReportRoutes } from "./routes/reports.js";
import { registerReturnRoutes } from "./routes/returns.js";
import { registerTelecomRoutes } from "./routes/telecom.js";
import { registerTodoRoutes } from "./routes/todo.js";
import { registerWebhookRoutes } from "./routes/webhooks.js";
import { createTelecomProvider, type TelecomProvider } from "./telecom/providers.js";

const LOG_REDACT_PATHS = [
  "req.headers.cookie",
  "req.headers.authorization",
  'req.headers["x-csrf-token"]',
  "req.body.password",
  "req.body.newPassword",
  "req.body.token",
  "req.body.code",
  "req.body.name",
  "req.body.employeeId",
  "req.body.designation",
  "req.body.email",
  "req.body.mobile",
  "req.body.number",
  "req.body.imei",
  "req.body.iccid",
  "*.password",
  "*.passwordHash",
  "*.name",
  "*.employeeId",
  "*.submittedName",
  "*.submittedMobile",
  "*.submittedDesignation",
  "*.email",
  "*.mobile",
  "*.number",
  "*.imei",
  "*.iccid",
  "*.token",
  "*.clientSecret",
];

export interface BuildAppOptions {
  env: Env;
  checkDb: () => Promise<DbHealthResult>;
  prisma?: PrismaClient;
  eventBus?: HandoverEventBus;
  metrics?: MetricsRegistry;
  notificationProvider?: NotificationProvider;
  notificationService?: NotificationService;
  telecomProvider?: TelecomProvider;
  billOcrExtract?: OcrExtractFn;
  onQueueParseBill?: (billId: string, actor: string) => Promise<void>;
  onPasswordResetLink?: (payload: PasswordResetLinkPayload) => void | Promise<void>;
  logger?: boolean;
  logStream?: Writable;
}

/** Builds and configures the Fastify application with security middleware and routes. */
export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { env, checkDb, prisma, onPasswordResetLink, logStream, billOcrExtract, onQueueParseBill } =
    options;
  const eventBus = options.eventBus ?? new HandoverEventBus();
  const metrics = options.metrics ?? new MetricsRegistry();

  const loggerEnabled = options.logger ?? env.NODE_ENV !== "test";
  const loggerConfig = loggerEnabled
    ? {
        level: env.LOG_LEVEL,
        redact: {
          paths: LOG_REDACT_PATHS,
          censor: "[REDACTED]",
        },
        ...(logStream ? { stream: logStream } : {}),
      }
    : false;

  const app = Fastify({
    logger: loggerConfig,
    bodyLimit: env.BODY_LIMIT_BYTES,
    requestIdHeader: "x-request-id",
    genReqId: (request) => {
      const incoming = request.headers["x-request-id"];
      if (typeof incoming === "string" && incoming.trim().length > 0) {
        return incoming.trim().slice(0, 64);
      }
      return randomUUID();
    },
  });

  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });

  app.addHook("onResponse", async (_request, reply) => {
    metrics.recordRequest(reply.statusCode, reply.elapsedTime);
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
  });

  const origins = env.CORS_ORIGIN.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  await app.register(cors, {
    origin: origins,
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-CSRF-Token", "X-Request-Id"],
  });

  await app.register(cookie);
  await app.register(rateLimit, {
    global: false,
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: "Validation failed",
        details: error.flatten(),
      });
    }

    const statusCode =
      typeof (error as { statusCode?: unknown }).statusCode === "number"
        ? (error as { statusCode: number }).statusCode
        : 500;

    if (statusCode >= 500) {
      app.log.error({ reqId: _request.id, statusCode }, "Unhandled server error");
      return reply.status(statusCode).send({
        error: "Internal server error",
      });
    }

    return reply.status(statusCode).send({
      error: error instanceof Error ? error.message : "Request failed",
    });
  });

  await registerHealthRoutes(app, { checkDb });
  await registerOpsRoutes(app, { prisma, metrics });
  app.get("/openapi.json", async () => generateOpenApiDocument());

  if (prisma) {
    const provider = options.notificationProvider ?? createNotificationProvider(env);
    const notificationService =
      options.notificationService ?? new NotificationService(prisma, provider, env.QUIET_HOURS_TZ);
    const telecomProvider = options.telecomProvider ?? createTelecomProvider(env);

    await registerAuthRoutes(app, { prisma, env, onPasswordResetLink });
    await registerActivityRoutes(app, { prisma });
    await registerAssetRoutes(app, { prisma, env });
    await registerBillRoutes(app, { prisma, env, ocrExtract: billOcrExtract, onQueueParseBill });
    await registerAnalyticsRoutes(app, { prisma });
    await registerReportRoutes(app, { prisma });
    await registerEmployeeRoutes(app, { prisma });
    await registerPrivacyRoutes(app, { prisma });
    await registerPublicEmployeeRoutes(app, { prisma, env, eventBus });
    await registerHandoverAuthRoutes(app, { prisma, env, eventBus });
    await registerHandoverRoutes(app, { prisma, env, eventBus });
    await registerReturnRoutes(app, { prisma, env, eventBus, notificationService });
    await registerNotificationRoutes(app, { prisma, env, notificationService });
    await registerTelecomRoutes(app, { prisma, env, telecomProvider });
    await registerWebhookRoutes(app, { env, notificationService });
    await registerTodoRoutes(app, { prisma });
    await registerQrResolverRoutes(app, { prisma, env, eventBus });
  }

  return app;
}
