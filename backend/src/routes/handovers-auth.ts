import { HandoverState, TransferState, type PrismaClient } from "@prisma/client";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Env } from "../config/env.js";
import { verifyHandoverCodeHash } from "../lib/crypto.js";
import type { HandoverEventBus } from "../lib/events.js";
import { setHandoverSessionCookie } from "../lib/handover-session.js";

const MAX_CODE_ATTEMPTS = 3;

const verifyCodeBodySchema = z
  .object({
    token: z.string().trim().min(1).max(128).optional(),
    assetId: z.string().trim().min(1).max(64).optional(),
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "Code must be 6 digits"),
  })
  .refine((data) => Boolean(data.token || data.assetId), {
    message: "Either token or assetId is required",
  });

/** Registers employee handover code verification with 3-attempt server-side lockout. */
export async function registerHandoverAuthRoutes(
  app: FastifyInstance,
  deps: { prisma: PrismaClient; env: Env; eventBus?: HandoverEventBus },
): Promise<void> {
  const { prisma, env, eventBus } = deps;

  const verifyHandler = async (request: FastifyRequest, reply: FastifyReply) => {
    const { token, assetId, code } = verifyCodeBodySchema.parse(request.body);

    let handover = null;
    let resolvedTransferRole: "release" | "receive" | undefined;
    if (token) {
      handover = await prisma.handover.findFirst({
        where: { token },
        include: {
          releaseForTransfer: { select: { id: true } },
          receiveForTransfer: { select: { id: true } },
        },
      });
    } else if (assetId) {
      const transferSession =
        typeof prisma.transferSession?.findFirst === "function"
          ? await prisma.transferSession.findFirst({
              where: {
                assetId,
                state: {
                  in: [
                    TransferState.RELEASE_PENDING,
                    TransferState.RECEIVE_PENDING,
                    TransferState.READY_FOR_APPROVAL,
                  ],
                },
              },
              include: {
                releaseHandover: {
                  include: {
                    releaseForTransfer: { select: { id: true } },
                    receiveForTransfer: { select: { id: true } },
                  },
                },
                receiveHandover: {
                  include: {
                    releaseForTransfer: { select: { id: true } },
                    receiveForTransfer: { select: { id: true } },
                  },
                },
              },
              orderBy: { createdAt: "desc" },
            })
          : null;

      if (transferSession) {
        if (transferSession.state === TransferState.RELEASE_PENDING) {
          handover = transferSession.releaseHandover;
          resolvedTransferRole = "release";
        } else {
          handover = transferSession.receiveHandover;
          resolvedTransferRole = "receive";
        }
      } else {
        handover = await prisma.handover.findFirst({
          where: {
            assetId,
            state: { in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.LOCKED] },
          },
          include: {
            releaseForTransfer: { select: { id: true } },
            receiveForTransfer: { select: { id: true } },
          },
          orderBy: { createdAt: "desc" },
        });
      }
    }

    if (!handover && assetId && typeof prisma.handoverItem?.findFirst === "function") {
      const item = await prisma.handoverItem.findFirst({
        where: {
          assetId,
          batch: {
            state: { in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.LOCKED] },
          },
        },
        include: { batch: true },
        orderBy: { createdAt: "desc" },
      });
      if (item?.batch) {
        const batch = item.batch;
        if (batch.state === HandoverState.LOCKED) {
          return reply.status(423).send({ ok: false, error: "locked", attemptsRemaining: 0 });
        }
        if (batch.expiresAt.getTime() <= Date.now()) {
          await prisma.handoverBatch.update({
            where: { id: batch.id },
            data: { state: HandoverState.EXPIRED },
          });
          return reply.status(410).send({ ok: false, error: "expired" });
        }
        if (!verifyHandoverCodeHash(code, batch.codeHash)) {
          const nextAttempts = batch.attempts + 1;
          const locked = nextAttempts >= MAX_CODE_ATTEMPTS;
          await prisma.handoverBatch.update({
            where: { id: batch.id },
            data: {
              attempts: nextAttempts,
              ...(locked ? { state: HandoverState.LOCKED } : {}),
            },
          });
          if (locked) {
            return reply.status(423).send({ ok: false, error: "locked", attemptsRemaining: 0 });
          }
          return reply.status(400).send({
            ok: false,
            error: "wrong",
            attemptsRemaining: MAX_CODE_ATTEMPTS - nextAttempts,
          });
        }
        if (batch.state === HandoverState.WAITING) {
          await prisma.$transaction(async (tx) => {
            await tx.handoverBatch.update({
              where: { id: batch.id },
              data: { state: HandoverState.SCANNED },
            });
            await tx.handoverItem.updateMany({
              where: { batchId: batch.id, state: HandoverState.WAITING },
              data: { state: HandoverState.SCANNED },
            });
          });
          eventBus?.emit({
            event: "handover.scanned",
            token: batch.token,
            assetId,
            kind: batch.kind,
            state: HandoverState.SCANNED,
            expiresAt: batch.expiresAt.toISOString(),
          });
        }
        setHandoverSessionCookie(reply, batch.token, env);
        return reply.status(200).send({ ok: true, token: batch.token, kind: batch.kind });
      }
    }

    if (!handover) {
      return reply.status(404).send({ ok: false, error: "none" });
    }

    if (handover.state === HandoverState.LOCKED) {
      return reply.status(423).send({ ok: false, error: "locked", attemptsRemaining: 0 });
    }

    if (handover.state !== HandoverState.WAITING && handover.state !== HandoverState.SCANNED) {
      return reply.status(404).send({ ok: false, error: "none" });
    }

    if (handover.expiresAt.getTime() <= Date.now()) {
      await prisma.handover.update({
        where: { id: handover.id },
        data: { state: HandoverState.EXPIRED },
      });
      eventBus?.emit({
        event: "handover.expired",
        token: handover.token,
        assetId: handover.assetId,
        kind: handover.kind,
        state: HandoverState.EXPIRED,
        expiresAt: handover.expiresAt.toISOString(),
      });
      return reply.status(410).send({ ok: false, error: "expired" });
    }

    const valid = verifyHandoverCodeHash(code, handover.codeHash);
    if (!valid) {
      const nextAttempts = handover.attempts + 1;
      const locked = nextAttempts >= MAX_CODE_ATTEMPTS;

      await prisma.$transaction(async (tx) => {
        await tx.handover.update({
          where: { id: handover.id },
          data: {
            attempts: nextAttempts,
            ...(locked ? { state: HandoverState.LOCKED } : {}),
          },
        });

        if (locked) {
          await tx.activityLog.create({
            data: {
              action: "Handover locked",
              assetId: handover.assetId,
              assetRef: handover.assetId,
              details: "Locked after 3 incorrect verification code attempts",
              actor: "System",
            },
          });
        }
      });

      if (locked) {
        eventBus?.emit({
          event: "handover.locked",
          token: handover.token,
          assetId: handover.assetId,
          kind: handover.kind,
          state: HandoverState.LOCKED,
          expiresAt: handover.expiresAt.toISOString(),
        });
        return reply.status(423).send({ ok: false, error: "locked", attemptsRemaining: 0 });
      }

      return reply.status(400).send({
        ok: false,
        error: "wrong",
        attemptsRemaining: MAX_CODE_ATTEMPTS - nextAttempts,
      });
    }

    if (handover.state === HandoverState.WAITING) {
      await prisma.handover.update({
        where: { id: handover.id },
        data: { state: HandoverState.SCANNED },
      });
      eventBus?.emit({
        event: "handover.scanned",
        token: handover.token,
        assetId: handover.assetId,
        kind: handover.kind,
        state: HandoverState.SCANNED,
        expiresAt: handover.expiresAt.toISOString(),
      });
    }

    setHandoverSessionCookie(reply, handover.token, env);
    const transferRole =
      resolvedTransferRole ??
      (handover.releaseForTransfer
        ? "release"
        : handover.receiveForTransfer
          ? "receive"
          : undefined);

    return reply.status(200).send({
      ok: true,
      token: handover.token,
      kind: handover.kind,
      ...(transferRole ? { transferRole } : {}),
    });
  };

  const routeConfig = {
    config: {
      rateLimit: {
        max: env.LOGIN_RATE_LIMIT_MAX * 2,
        timeWindow: env.LOGIN_RATE_LIMIT_WINDOW_MS,
      },
    },
  };

  app.post("/public/handovers/verify", routeConfig, verifyHandler);
  app.post("/handovers/verify-code", routeConfig, verifyHandler);
}
