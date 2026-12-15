import { AssetType, type PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Env } from "../config/env.js";
import { maskIccid, maskNumber } from "../lib/masking.js";
import { makeRequireOperator, requireCsrf } from "../lib/session-guard.js";
import {
  hasAirtelCredentials,
  maskTelecomSimInfo,
  TelecomProviderError,
  type TelecomProvider,
} from "../telecom/providers.js";

const assetParamSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

const confirmedTelecomActionSchema = z.object({
  reason: z.string().trim().min(3, "A clear reason (min 3 characters) is required").max(500),
  confirm: z.literal(true, {
    errorMap: () => ({
      message:
        "Explicit confirmation (confirm: true) is required before calling the telecom provider.",
    }),
  }),
});

/** Registers TelecomProvider status check, list, confirmed suspend/block/reactivate, and audit routes. */
export async function registerTelecomRoutes(
  app: FastifyInstance,
  deps: { prisma: PrismaClient; env: Env; telecomProvider: TelecomProvider },
): Promise<void> {
  const { prisma, env, telecomProvider } = deps;
  const requireOperator = makeRequireOperator(prisma);

  app.get(
    "/telecom/provider",
    {
      preHandler: [requireOperator],
    },
    async () => ({
      provider: telecomProvider.name,
      mode: telecomProvider.mode,
      airtelConfigured: hasAirtelCredentials(env),
      confirmationRequired: true,
    }),
  );

  app.get(
    "/telecom/sims",
    {
      preHandler: [requireOperator],
    },
    async (_request, reply) => {
      try {
        const sims = await telecomProvider.listSims();
        return {
          provider: telecomProvider.name,
          mode: telecomProvider.mode,
          sims: sims.map(maskTelecomSimInfo),
        };
      } catch (err) {
        if (err instanceof TelecomProviderError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  app.get(
    "/telecom/requests",
    {
      preHandler: [requireOperator],
    },
    async () => {
      const rows = await prisma.telecomRequest.findMany({
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      return {
        requests: rows.map((r) => ({
          id: r.id,
          assetId: r.assetId,
          iccid: maskIccid(r.iccid) ?? "••••",
          action: r.action,
          provider: r.provider,
          mode: r.mode,
          reference: r.reference,
          status: r.status,
          reason: r.reason,
          draftText: r.draftText,
          confirmedBy: r.confirmedBy,
          confirmedAt: r.confirmedAt.toISOString(),
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  );

  app.get(
    "/assets/:id/telecom-status",
    {
      preHandler: [requireOperator],
    },
    async (request, reply) => {
      const { id } = assetParamSchema.parse(request.params);
      const asset = await prisma.asset.findUnique({
        where: { id },
        select: { id: true, type: true, iccid: true },
      });

      if (!asset) {
        return reply.status(404).send({ error: "Asset not found" });
      }
      if (asset.type !== AssetType.SIM || !asset.iccid) {
        return reply
          .status(400)
          .send({ error: "Telecom status is only available for SIMs with an ICCID." });
      }

      try {
        const status = await telecomProvider.getSimStatus(asset.iccid);
        return {
          assetId: asset.id,
          status: maskTelecomSimInfo(status),
        };
      } catch (err) {
        if (err instanceof TelecomProviderError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  async function handleConfirmedAction(
    assetId: string,
    kind: "SUSPEND" | "BLOCK" | "REACTIVATE",
    bodyRaw: unknown,
    operatorName: string,
    reply: { status: (code: number) => { send: (payload: unknown) => unknown } },
  ) {
    const { reason } = confirmedTelecomActionSchema.parse(bodyRaw);

    const asset = await prisma.asset.findUnique({
      where: { id: assetId },
      select: { id: true, type: true, iccid: true, number: true, status: true },
    });

    if (!asset) {
      return reply.status(404).send({ error: "Asset not found" });
    }
    if (asset.type !== AssetType.SIM || !asset.iccid) {
      return reply
        .status(400)
        .send({ error: "Only SIM assets with an ICCID can be sent to the telecom provider." });
    }

    let providerResult;
    try {
      if (kind === "REACTIVATE") {
        providerResult = await telecomProvider.reactivate(asset.iccid, {
          reason,
          assetId: asset.id,
          maskedNumber: maskNumber(asset.number),
          actor: operatorName,
        });
      } else {
        providerResult = await telecomProvider.suspend(asset.iccid, {
          kind,
          reason,
          assetId: asset.id,
          maskedNumber: maskNumber(asset.number),
          actor: operatorName,
        });
      }
    } catch (err) {
      if (err instanceof TelecomProviderError) {
        await prisma.activityLog.create({
          data: {
            action: `Telecom ${kind.toLowerCase()} failed`,
            assetId: asset.id,
            assetRef: asset.id,
            details: `${operatorName} attempted ${kind.toLowerCase()} (${reason}): ${err.message}`,
            actor: operatorName,
          },
        });
        return reply.status(err.statusCode).send({ error: err.message });
      }
      throw err;
    }

    const now = new Date();
    const logAction =
      providerResult.mode === "MANUAL"
        ? kind === "BLOCK"
          ? "Telecom block drafted"
          : kind === "REACTIVATE"
            ? "Telecom reactivation drafted"
            : "Telecom suspend drafted"
        : kind === "BLOCK"
          ? "Telecom SIM blocked"
          : kind === "REACTIVATE"
            ? "Telecom SIM reactivated"
            : "Telecom SIM suspended";

    const createdRequest = await prisma.$transaction(async (tx) => {
      const reqRow = await tx.telecomRequest.create({
        data: {
          assetId: asset.id,
          iccid: asset.iccid!,
          action: kind,
          provider: providerResult.provider,
          mode: providerResult.mode,
          reference: providerResult.reference,
          status: providerResult.status,
          reason,
          draftText: providerResult.draftText ?? null,
          confirmedBy: operatorName,
          confirmedAt: now,
        },
      });

      await tx.activityLog.create({
        data: {
          action: logAction,
          assetId: asset.id,
          assetRef: asset.id,
          details: `${providerResult.message} Confirmed by ${operatorName}. Reason: ${reason}. Reference: ${providerResult.reference}`,
          actor: operatorName,
        },
      });

      return reqRow;
    });

    return reply.status(200).send({
      ok: true,
      request: {
        id: createdRequest.id,
        assetId: createdRequest.assetId,
        iccid: maskIccid(createdRequest.iccid) ?? "••••",
        action: createdRequest.action,
        provider: createdRequest.provider,
        mode: createdRequest.mode,
        reference: createdRequest.reference,
        status: createdRequest.status,
        reason: createdRequest.reason,
        draftText: createdRequest.draftText,
        confirmedBy: createdRequest.confirmedBy,
        confirmedAt: createdRequest.confirmedAt.toISOString(),
      },
      message: providerResult.message,
    });
  }

  app.post(
    "/assets/:id/suspend",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = assetParamSchema.parse(request.params);
      return handleConfirmedAction(id, "SUSPEND", request.body, request.operator!.name, reply);
    },
  );

  app.post(
    "/assets/:id/block",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = assetParamSchema.parse(request.params);
      return handleConfirmedAction(id, "BLOCK", request.body, request.operator!.name, reply);
    },
  );

  app.post(
    "/assets/:id/reactivate",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = assetParamSchema.parse(request.params);
      return handleConfirmedAction(id, "REACTIVATE", request.body, request.operator!.name, reply);
    },
  );
}
