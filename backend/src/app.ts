import cors from "@fastify/cors";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import type { Env } from "./config/env.js";
import type { DbHealthResult } from "./db/prisma.js";
import { registerHealthRoutes } from "./routes/health.js";

export interface BuildAppOptions {
  env: Env;
  checkDb: () => Promise<DbHealthResult>;
  logger?: boolean;
}

/** Builds and configures the Fastify application instance. */
export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { env, checkDb } = options;

  const app = Fastify({
    logger:
      options.logger ??
      (env.NODE_ENV === "test"
        ? false
        : {
            level: env.LOG_LEVEL,
          }),
  });

  const origins = env.CORS_ORIGIN.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  await app.register(cors, {
    origin: origins.length === 1 ? origins[0] : origins,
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
      app.log.error(error);
      return reply.status(statusCode).send({
        error: "Internal server error",
      });
    }

    return reply.status(statusCode).send({
      error: error instanceof Error ? error.message : "Request failed",
    });
  });

  await registerHealthRoutes(app, { checkDb });

  return app;
}
