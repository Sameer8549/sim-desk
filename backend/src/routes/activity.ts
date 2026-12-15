import { Prisma, type PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { makeRequireOperator, requireCsrf } from "../lib/session-guard.js";

const activityQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  action: z.string().trim().max(80).optional(),
  dateFrom: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "dateFrom must be YYYY-MM-DD")
    .optional(),
  dateTo: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "dateTo must be YYYY-MM-DD")
    .optional(),
  assetId: z.string().trim().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

const createActivityBodySchema = z.object({
  action: z.string().trim().min(1).max(80),
  asset: z.string().trim().min(1).max(64).default("—"),
  details: z.string().trim().min(1).max(500),
});

/** Registers append-only activity log query and operator audit logging endpoints. */
export async function registerActivityRoutes(
  app: FastifyInstance,
  deps: { prisma: PrismaClient },
): Promise<void> {
  const { prisma } = deps;
  const requireOperator = makeRequireOperator(prisma);

  app.get(
    "/activity",
    {
      preHandler: [requireOperator],
    },
    async (request) => {
      const query = activityQuerySchema.parse(request.query);
      const conditions: Prisma.ActivityLogWhereInput[] = [];

      if (query.action && query.action !== "All actions") {
        conditions.push({ action: query.action });
      }
      if (query.assetId) {
        conditions.push({ OR: [{ assetId: query.assetId }, { assetRef: query.assetId }] });
      }
      if (query.dateFrom) {
        conditions.push({ ts: { gte: new Date(`${query.dateFrom}T00:00:00.000Z`) } });
      }
      if (query.dateTo) {
        conditions.push({ ts: { lte: new Date(`${query.dateTo}T23:59:59.999Z`) } });
      }
      if (query.q && query.q.length > 0) {
        conditions.push({
          OR: [
            { action: { contains: query.q, mode: "insensitive" } },
            { assetRef: { contains: query.q, mode: "insensitive" } },
            { details: { contains: query.q, mode: "insensitive" } },
            { actor: { contains: query.q, mode: "insensitive" } },
          ],
        });
      }

      const where: Prisma.ActivityLogWhereInput = conditions.length > 0 ? { AND: conditions } : {};

      const [entries, distinctActions] = await Promise.all([
        prisma.activityLog.findMany({
          where,
          orderBy: { ts: "desc" },
          take: query.limit,
        }),
        prisma.activityLog.findMany({
          distinct: ["action"],
          select: { action: true },
          orderBy: { action: "asc" },
        }),
      ]);

      return {
        entries: entries.map((e) => ({
          id: e.id,
          ts: e.ts.toISOString(),
          action: e.action,
          asset: e.assetId ?? e.assetRef,
          details: e.details,
          who: e.actor,
        })),
        actions: distinctActions.map((a) => a.action),
      };
    },
  );

  app.post(
    "/activity",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const body = createActivityBodySchema.parse(request.body);
      const operator = request.operator!;

      const assetExists =
        body.asset && body.asset !== "—"
          ? await prisma.asset.findUnique({ where: { id: body.asset }, select: { id: true } })
          : null;

      const created = await prisma.activityLog.create({
        data: {
          action: body.action,
          assetId: assetExists ? assetExists.id : null,
          assetRef: body.asset || "—",
          details: body.details,
          actor: operator.name,
        },
      });

      return reply.status(201).send({
        entry: {
          id: created.id,
          ts: created.ts.toISOString(),
          action: created.action,
          asset: created.assetId ?? created.assetRef,
          details: created.details,
          who: created.actor,
        },
      });
    },
  );
}
