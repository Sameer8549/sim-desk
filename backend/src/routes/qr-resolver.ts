import { HandoverKind, HandoverState, TransferState, type PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Env } from "../config/env.js";
import { sha256Hex } from "../lib/crypto.js";
import type { HandoverEventBus } from "../lib/events.js";

const assetParamSchema = z.object({
  assetId: z.string().trim().min(1).max(64),
});

const ASSET_RATE_WINDOW_MS = 60_000;
const ASSET_RATE_MAX = 60;

/** Resolves open handover or transfer status for a scanned QR URL without leaking secrets. */
export async function registerQrResolverRoutes(
  app: FastifyInstance,
  deps: {
    prisma: PrismaClient;
    env: Env;
    eventBus: HandoverEventBus;
    assetRateLimitMax?: number;
  },
): Promise<void> {
  const { prisma, env, eventBus, assetRateLimitMax = ASSET_RATE_MAX } = deps;
  const assetHits = new Map<string, number[]>();

  const checkPerAssetLimit = (assetId: string, nowMs: number): boolean => {
    const key = assetId.toUpperCase();
    const hits = (assetHits.get(key) ?? []).filter((ts) => nowMs - ts < ASSET_RATE_WINDOW_MS);
    if (hits.length >= assetRateLimitMax) {
      assetHits.set(key, hits);
      return false;
    }
    hits.push(nowMs);
    assetHits.set(key, hits);
    return true;
  };

  const logScanEvent = async (assetId: string, outcome: string, ip: string) => {
    await prisma.scanEvent.create({
      data: {
        assetId,
        outcome,
        ipHash: sha256Hex(ip || "unknown"),
      },
    });
  };

  const markScanned = async (handover: {
    id: string;
    token: string;
    assetId: string;
    kind: HandoverKind;
    state: HandoverState;
    expiresAt: Date;
    batchId?: string | null;
  }) => {
    if (handover.state !== HandoverState.WAITING) return;
    await prisma.$transaction(async (tx) => {
      const updated = await tx.handover.updateMany({
        where: { id: handover.id, state: HandoverState.WAITING },
        data: { state: HandoverState.SCANNED },
      });
      if (updated.count > 0 && handover.batchId) {
        await tx.handoverBatch.updateMany({
          where: { id: handover.batchId, state: HandoverState.WAITING },
          data: { state: HandoverState.SCANNED },
        });
        await tx.handoverItem.updateMany({
          where: { batchId: handover.batchId, state: HandoverState.WAITING },
          data: { state: HandoverState.SCANNED },
        });
      }
    });
    eventBus.emit({
      event: "handover.scanned",
      token: handover.token,
      assetId: handover.assetId,
      kind: handover.kind,
      state: HandoverState.SCANNED,
      expiresAt: handover.expiresAt.toISOString(),
    });
  };

  const markExpired = async (handover: {
    id: string;
    token: string;
    assetId: string;
    kind: HandoverKind;
    state: HandoverState;
    expiresAt: Date;
  }) => {
    if (
      handover.state !== HandoverState.WAITING &&
      handover.state !== HandoverState.SCANNED &&
      handover.state !== HandoverState.FILLED
    ) {
      return;
    }
    const updated = await prisma.handover.updateMany({
      where: {
        id: handover.id,
        state: { in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.FILLED] },
      },
      data: { state: HandoverState.EXPIRED },
    });
    if (updated.count > 0) {
      eventBus.emit({
        event: "handover.expired",
        token: handover.token,
        assetId: handover.assetId,
        kind: handover.kind,
        state: HandoverState.EXPIRED,
        expiresAt: handover.expiresAt.toISOString(),
      });
    }
  };

  app.get(
    "/s/:assetId",
    {
      config: {
        rateLimit: {
          max: 30,
          timeWindow: 60_000,
        },
      },
    },
    async (request, reply) => {
      const parsed = assetParamSchema.safeParse(request.params);
      const base = env.PUBLIC_APP_URL.replace(/\/$/, "");
      reply.header("Cache-Control", "no-store");

      if (!parsed.success) {
        return reply.redirect(`${base}/employee-arrival/index.html?state=not-found`, 302);
      }

      const rawAssetId = parsed.data.assetId;
      const now = new Date();
      if (!checkPerAssetLimit(rawAssetId, now.getTime())) {
        return reply.status(429).send({
          error: "Too many scans for this item. Wait a minute and try again.",
        });
      }

      const asset = await prisma.asset.findUnique({
        where: { id: rawAssetId },
        select: { id: true },
      });

      if (!asset) {
        await logScanEvent(rawAssetId, "NOT_FOUND", request.ip);
        return reply.redirect(`${base}/employee-arrival/index.html?state=not-found`, 302);
      }

      const encodedId = encodeURIComponent(asset.id);

      // 1. Active two-step transfer session takes precedence
      const transferSession = await prisma.transferSession.findFirst({
        where: {
          assetId: asset.id,
          state: {
            in: [
              TransferState.RELEASE_PENDING,
              TransferState.RECEIVE_PENDING,
              TransferState.READY_FOR_APPROVAL,
            ],
          },
        },
        include: {
          releaseHandover: true,
          receiveHandover: true,
        },
        orderBy: { createdAt: "desc" },
      });

      if (transferSession) {
        if (transferSession.state === TransferState.READY_FOR_APPROVAL) {
          await logScanEvent(asset.id, "COMPLETED", request.ip);
          return reply.redirect(
            `${base}/employee-arrival/index.html?a=${encodedId}&state=completed`,
            302,
          );
        }

        const stepHandover =
          transferSession.state === TransferState.RELEASE_PENDING
            ? transferSession.releaseHandover
            : transferSession.receiveHandover;

        if (stepHandover.state === HandoverState.LOCKED) {
          await logScanEvent(asset.id, "LOCKED", request.ip);
          return reply.redirect(
            `${base}/employee-arrival/index.html?a=${encodedId}&state=locked`,
            302,
          );
        }

        if (stepHandover.expiresAt.getTime() <= now.getTime()) {
          await markExpired(stepHandover);
          await logScanEvent(asset.id, "EXPIRED", request.ip);
          return reply.redirect(
            `${base}/employee-arrival/index.html?a=${encodedId}&state=expired`,
            302,
          );
        }

        if (
          stepHandover.state === HandoverState.WAITING ||
          stepHandover.state === HandoverState.SCANNED
        ) {
          await markScanned(stepHandover);
          if (transferSession.state === TransferState.RELEASE_PENDING) {
            await logScanEvent(asset.id, "TRANSFER_RELEASE", request.ip);
            return reply.redirect(
              `${base}/employee-return-transfer/index.html?a=${encodedId}&flow=transfer-release`,
              302,
            );
          }
          await logScanEvent(asset.id, "TRANSFER_RECEIVE", request.ip);
          return reply.redirect(
            `${base}/employee-arrival/index.html?a=${encodedId}&flow=transfer-receive`,
            302,
          );
        }
      }

      // 2. Compare latest single-asset Handover and latest HandoverBatch item (newest wins, open takes precedence)
      const [latestHandover, latestItem] = await Promise.all([
        prisma.handover.findFirst({
          where: { assetId: asset.id },
          orderBy: { createdAt: "desc" },
        }),
        typeof prisma.handoverItem?.findFirst === "function"
          ? prisma.handoverItem.findFirst({
              where: { assetId: asset.id },
              include: { batch: true },
              orderBy: { createdAt: "desc" },
            })
          : Promise.resolve(null),
      ]);

      const latestBatch = latestItem?.batch ?? null;
      const handoverOpen =
        Boolean(latestHandover) &&
        (latestHandover!.state === HandoverState.WAITING ||
          latestHandover!.state === HandoverState.SCANNED) &&
        latestHandover!.expiresAt.getTime() > now.getTime();
      const batchOpen =
        Boolean(latestBatch) &&
        (latestBatch!.state === HandoverState.WAITING ||
          latestBatch!.state === HandoverState.SCANNED) &&
        latestBatch!.expiresAt.getTime() > now.getTime();

      const sameLinkedHandover =
        Boolean(latestHandover?.batchId) &&
        Boolean(latestBatch) &&
        latestHandover!.batchId === latestBatch!.id;
      const preferBatch =
        !sameLinkedHandover &&
        (batchOpen && !handoverOpen
          ? true
          : handoverOpen && !batchOpen
            ? false
            : Boolean(latestBatch) &&
              (!latestHandover ||
                latestBatch!.createdAt.getTime() > latestHandover.createdAt.getTime()));

      if (preferBatch && latestBatch) {
        if (batchOpen) {
          if (latestBatch.state === HandoverState.WAITING) {
            await prisma.$transaction(async (tx) => {
              await tx.handoverBatch.updateMany({
                where: { id: latestBatch.id, state: HandoverState.WAITING },
                data: { state: HandoverState.SCANNED },
              });
              await tx.handoverItem.updateMany({
                where: { batchId: latestBatch.id, state: HandoverState.WAITING },
                data: { state: HandoverState.SCANNED },
              });
            });
            eventBus.emit({
              event: "handover.scanned",
              token: latestBatch.token,
              assetId: asset.id,
              kind: latestBatch.kind,
              state: HandoverState.SCANNED,
              expiresAt: latestBatch.expiresAt.toISOString(),
            });
          }
          if (latestBatch.kind === HandoverKind.RETURN) {
            await logScanEvent(asset.id, "RETURN_OPEN", request.ip);
            return reply.redirect(
              `${base}/employee-return-transfer/index.html?a=${encodedId}&flow=return`,
              302,
            );
          }
          await logScanEvent(asset.id, "ISSUE_OPEN", request.ip);
          return reply.redirect(`${base}/employee-arrival/index.html?a=${encodedId}`, 302);
        }
        if (
          latestBatch.state === HandoverState.EXPIRED ||
          ((latestBatch.state === HandoverState.WAITING ||
            latestBatch.state === HandoverState.SCANNED ||
            latestBatch.state === HandoverState.FILLED) &&
            latestBatch.expiresAt.getTime() <= now.getTime())
        ) {
          await logScanEvent(asset.id, "EXPIRED", request.ip);
          return reply.redirect(
            `${base}/employee-arrival/index.html?a=${encodedId}&state=expired`,
            302,
          );
        }
        if (latestBatch.state === HandoverState.LOCKED) {
          await logScanEvent(asset.id, "LOCKED", request.ip);
          return reply.redirect(
            `${base}/employee-arrival/index.html?a=${encodedId}&state=locked`,
            302,
          );
        }
        if (
          latestBatch.state === HandoverState.FILLED ||
          latestBatch.state === HandoverState.APPROVED
        ) {
          await logScanEvent(asset.id, "COMPLETED", request.ip);
          return reply.redirect(
            `${base}/employee-arrival/index.html?a=${encodedId}&state=completed`,
            302,
          );
        }
      }

      if (latestHandover) {
        if (handoverOpen) {
          await markScanned(latestHandover);
          if (latestHandover.kind === HandoverKind.RETURN) {
            await logScanEvent(asset.id, "RETURN_OPEN", request.ip);
            return reply.redirect(
              `${base}/employee-return-transfer/index.html?a=${encodedId}&flow=return`,
              302,
            );
          }
          await logScanEvent(asset.id, "ISSUE_OPEN", request.ip);
          return reply.redirect(`${base}/employee-arrival/index.html?a=${encodedId}`, 302);
        }

        if (
          (latestHandover.state === HandoverState.WAITING ||
            latestHandover.state === HandoverState.SCANNED ||
            latestHandover.state === HandoverState.FILLED) &&
          latestHandover.expiresAt.getTime() <= now.getTime()
        ) {
          await markExpired(latestHandover);
          await logScanEvent(asset.id, "EXPIRED", request.ip);
          return reply.redirect(
            `${base}/employee-arrival/index.html?a=${encodedId}&state=expired`,
            302,
          );
        }

        if (latestHandover.state === HandoverState.EXPIRED) {
          await logScanEvent(asset.id, "EXPIRED", request.ip);
          return reply.redirect(
            `${base}/employee-arrival/index.html?a=${encodedId}&state=expired`,
            302,
          );
        }

        if (latestHandover.state === HandoverState.LOCKED) {
          await logScanEvent(asset.id, "LOCKED", request.ip);
          return reply.redirect(
            `${base}/employee-arrival/index.html?a=${encodedId}&state=locked`,
            302,
          );
        }

        if (
          latestHandover.state === HandoverState.FILLED ||
          latestHandover.state === HandoverState.APPROVED
        ) {
          await logScanEvent(asset.id, "COMPLETED", request.ip);
          return reply.redirect(
            `${base}/employee-arrival/index.html?a=${encodedId}&state=completed`,
            302,
          );
        }
      }

      // 3. Multi-item return batch fallback (HandoverItem -> HandoverBatch)
      const latestItem =
        typeof prisma.handoverItem?.findFirst === "function"
          ? await prisma.handoverItem.findFirst({
              where: { assetId: asset.id },
              include: { batch: true },
              orderBy: { createdAt: "desc" },
            })
          : null;

      if (latestItem?.batch) {
        const batch = latestItem.batch;
        if (
          (batch.state === HandoverState.WAITING || batch.state === HandoverState.SCANNED) &&
          batch.expiresAt.getTime() > now.getTime()
        ) {
          if (batch.state === HandoverState.WAITING) {
            await prisma.$transaction(async (tx) => {
              await tx.handoverBatch.updateMany({
                where: { id: batch.id, state: HandoverState.WAITING },
                data: { state: HandoverState.SCANNED },
              });
              await tx.handoverItem.updateMany({
                where: { batchId: batch.id, state: HandoverState.WAITING },
                data: { state: HandoverState.SCANNED },
              });
            });
            eventBus.emit({
              event: "handover.scanned",
              token: batch.token,
              assetId: asset.id,
              kind: batch.kind,
              state: HandoverState.SCANNED,
              expiresAt: batch.expiresAt.toISOString(),
            });
          }
          await logScanEvent(asset.id, "RETURN_OPEN", request.ip);
          return reply.redirect(
            `${base}/employee-return-transfer/index.html?a=${encodedId}&flow=return`,
            302,
          );
        }
        if (batch.state === HandoverState.EXPIRED || batch.expiresAt.getTime() <= now.getTime()) {
          await logScanEvent(asset.id, "EXPIRED", request.ip);
          return reply.redirect(
            `${base}/employee-arrival/index.html?a=${encodedId}&state=expired`,
            302,
          );
        }
        if (batch.state === HandoverState.LOCKED) {
          await logScanEvent(asset.id, "LOCKED", request.ip);
          return reply.redirect(
            `${base}/employee-arrival/index.html?a=${encodedId}&state=locked`,
            302,
          );
        }
        if (batch.state === HandoverState.FILLED || batch.state === HandoverState.APPROVED) {
          await logScanEvent(asset.id, "COMPLETED", request.ip);
          return reply.redirect(
            `${base}/employee-arrival/index.html?a=${encodedId}&state=completed`,
            302,
          );
        }
      }

      await logScanEvent(asset.id, "NO_OPEN_HANDOVER", request.ip);
      return reply.redirect(`${base}/employee-arrival/index.html?a=${encodedId}&state=none`, 302);
    },
  );
}
