import { AssetStatus, AssetType, type PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { maskAssetResponse } from "../lib/masking.js";
import { makeRequireOperator, requireCsrf } from "../lib/session-guard.js";

const listAssetsQuerySchema = z.object({
  type: z.nativeEnum(AssetType).optional(),
  status: z.nativeEnum(AssetStatus).optional(),
  q: z.string().trim().max(120).optional(),
});

const assetParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

const revealBodySchema = z
  .object({
    field: z.enum(["number", "imei", "iccid"]).optional(),
  })
  .optional();

/** Registers masked asset read routes and logged identifier reveal endpoint. */
export async function registerAssetRoutes(
  app: FastifyInstance,
  deps: { prisma: PrismaClient },
): Promise<void> {
  const { prisma } = deps;
  const requireOperator = makeRequireOperator(prisma);

  app.get(
    "/assets",
    {
      preHandler: [requireOperator],
    },
    async (request) => {
      const query = listAssetsQuerySchema.parse(request.query);
      const q = query.q?.trim();

      const assets = await prisma.asset.findMany({
        where: {
          ...(query.type ? { type: query.type } : {}),
          ...(query.status ? { status: query.status } : {}),
          ...(q
            ? {
                OR: [
                  { id: { contains: q, mode: "insensitive" } },
                  { number: { contains: q, mode: "insensitive" } },
                  { iccid: { contains: q, mode: "insensitive" } },
                  { imei: { contains: q, mode: "insensitive" } },
                  { device: { contains: q, mode: "insensitive" } },
                  { operator: { contains: q, mode: "insensitive" } },
                  { plan: { contains: q, mode: "insensitive" } },
                  { department: { contains: q, mode: "insensitive" } },
                  { holder: { name: { contains: q, mode: "insensitive" } } },
                ],
              }
            : {}),
        },
        include: {
          holder: {
            select: {
              id: true,
              name: true,
              employeeId: true,
              department: true,
              designation: true,
              mobile: true,
            },
          },
        },
        orderBy: { registeredAt: "desc" },
      });

      return {
        assets: assets.map(maskAssetResponse),
      };
    },
  );

  app.get(
    "/assets/:id",
    {
      preHandler: [requireOperator],
    },
    async (request, reply) => {
      const { id } = assetParamsSchema.parse(request.params);
      const asset = await prisma.asset.findUnique({
        where: { id },
        include: {
          holder: {
            select: {
              id: true,
              name: true,
              employeeId: true,
              department: true,
              designation: true,
              mobile: true,
            },
          },
        },
      });

      if (!asset) {
        return reply.status(404).send({ error: "Asset not found" });
      }

      return { asset: maskAssetResponse(asset) };
    },
  );

  app.post(
    "/assets/:id/reveal",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = assetParamsSchema.parse(request.params);
      const parsedBody = revealBodySchema.parse(request.body ?? {});
      const operator = request.operator!;

      const asset = await prisma.asset.findUnique({
        where: { id },
        select: {
          id: true,
          type: true,
          number: true,
          imei: true,
          iccid: true,
        },
      });

      if (!asset) {
        return reply.status(404).send({ error: "Asset not found" });
      }

      const field = parsedBody?.field ?? (asset.type === AssetType.SIM ? "number" : "imei");
      const value = asset[field];

      if (!value) {
        return reply.status(404).send({ error: `Field ${field} is not set on this asset` });
      }

      await prisma.activityLog.create({
        data: {
          action: "Number revealed",
          assetId: asset.id,
          assetRef: asset.id,
          details: `Full ${field} revealed on screen`,
          actor: operator.name,
        },
      });

      return reply.status(200).send({
        id: asset.id,
        field,
        value,
      });
    },
  );
}
