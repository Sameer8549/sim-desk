import type { PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import {
  analyticsQuerySchema,
  analyticsSeriesQuerySchema,
  getAnalyticsSeries,
  getAnalyticsSummary,
} from "../analytics/service.js";
import { makeRequireOperator } from "../lib/session-guard.js";

/** Registers /analytics/summary and /analytics/series endpoints. */
export async function registerAnalyticsRoutes(
  app: FastifyInstance,
  deps: { prisma: PrismaClient },
): Promise<void> {
  const { prisma } = deps;
  const requireOperator = makeRequireOperator(prisma);

  app.get(
    "/analytics/summary",
    {
      preHandler: [requireOperator],
    },
    async (request) => {
      const query = analyticsQuerySchema.parse(request.query);
      return getAnalyticsSummary(prisma, query);
    },
  );

  app.get(
    "/analytics/series",
    {
      preHandler: [requireOperator],
    },
    async (request) => {
      const query = analyticsSeriesQuerySchema.parse(request.query);
      return getAnalyticsSeries(prisma, query);
    },
  );
}
