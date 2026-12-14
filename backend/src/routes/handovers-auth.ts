import { HandoverState, type PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Env } from "../config/env.js";
import { verifyHandoverCodeHash } from "../lib/crypto.js";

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
  deps: { prisma: PrismaClient; env: Env },
): Promise<void> {
  const { prisma, env } = deps;

  app.post(
    "/handovers/verify-code",
    {
      config: {
        rateLimit: {
          max: env.LOGIN_RATE_LIMIT_MAX * 2,
          timeWindow: env.LOGIN_RATE_LIMIT_WINDOW_MS,
        },
      },
    },
    async (request, reply) => {
      const { token, assetId, code } = verifyCodeBodySchema.parse(request.body);

      const handover = await prisma.handover.findFirst({
        where: token
          ? { token }
          : {
              assetId,
              state: { in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.LOCKED] },
            },
        orderBy: { createdAt: "desc" },
      });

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
      }

      return reply.status(200).send({ ok: true, token: handover.token });
    },
  );
}
