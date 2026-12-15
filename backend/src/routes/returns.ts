import {
  AssetStatus,
  CapabilityScope,
  HandoverKind,
  HandoverState,
  ReturnCondition,
  type PrismaClient,
} from "@prisma/client";
import type { FastifyInstance, FastifyReply } from "fastify";
import { randomInt } from "node:crypto";
import { z } from "zod";
import type { Env } from "../config/env.js";
import {
  generate128BitToken,
  hashHandoverCode,
  sha256Hex,
  verifyHandoverCodeHash,
} from "../lib/crypto.js";
import type { HandoverEventBus } from "../lib/events.js";
import {
  DAY_MS,
  getLadderSettings,
  LADDER_SETTING_KEY,
  ladderSettingsSchema,
} from "../lib/ladder.js";
import { maskAssetResponse, maskNumber } from "../lib/masking.js";
import { readHandoverTokenFromCookie, setHandoverSessionCookie } from "../lib/handover-session.js";
import { makeRequireOperator, requireCsrf } from "../lib/session-guard.js";
import { NotificationRuleError, type NotificationService } from "../notifications/service.js";
import type { NotificationTemplateName } from "../notifications/templates.js";

class ReturnRouteError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

const returnItemInputSchema = z
  .object({
    assetId: z.string().trim().min(1).max(64),
    condition: z.enum(["GOOD", "DAMAGED", "Good", "Damaged"]).default("GOOD"),
    damageNote: z.string().trim().max(500).optional(),
  })
  .transform((item) => ({
    assetId: item.assetId,
    condition:
      item.condition.toUpperCase() === "DAMAGED" ? ReturnCondition.DAMAGED : ReturnCondition.GOOD,
    damageNote: item.damageNote?.trim() || undefined,
  }));

const openBatchReturnBodySchema = z
  .object({
    employeeId: z.string().trim().min(1).max(64),
    assetIds: z.array(z.string().trim().min(1).max(64)).min(1).max(50).optional(),
    items: z.array(returnItemInputSchema).min(1).max(50).optional(),
    condition: z.enum(["GOOD", "DAMAGED", "Good", "Damaged"]).optional(),
    conditions: z.record(z.enum(["GOOD", "DAMAGED", "Good", "Damaged"])).optional(),
    damageReason: z.string().trim().max(500).optional(),
    damageNotes: z.record(z.string().trim().max(500)).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      (!data.items || data.items.length === 0) &&
      (!data.assetIds || data.assetIds.length === 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide items or assetIds with at least one asset.",
      });
    }
  });

const batchParamSchema = z.object({
  id: z.string().trim().min(1).max(128),
});

const tokenParamSchema = z.object({
  token: z.string().trim().min(1).max(128),
});

const verifyBatchSchema = z.object({
  token: z.string().trim().min(1).max(128),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Code must be 6 digits"),
});

const assetParamSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

const chaseBodySchema = z.object({
  mode: z.enum(["whatsapp", "call"]).default("whatsapp"),
  note: z.string().trim().max(500).optional(),
});

const returnWithoutEmployeeBodySchema = z.object({
  reason: z.string().trim().min(1, "A reason is required").max(500),
});

const suspensionDraftBodySchema = z.object({
  reason: z.string().trim().min(1, "A reason is required").max(500),
});

/** Registers multi-item return batches, chase, return-without-employee, suspension drafts, and ladder settings. */
export async function registerReturnRoutes(
  app: FastifyInstance,
  deps: {
    prisma: PrismaClient;
    env: Env;
    eventBus: HandoverEventBus;
    notificationService: NotificationService;
  },
): Promise<void> {
  const { prisma, env, eventBus, notificationService } = deps;
  const requireOperator = makeRequireOperator(prisma);

  app.post(
    "/returns",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const body = openBatchReturnBodySchema.parse(request.body);
      const operator = request.operator!;

      const normalizedItems = body.items
        ? body.items
        : Array.from(new Set(body.assetIds!)).map((assetId) => {
            const rawCond = body.conditions?.[assetId] ?? body.condition ?? "GOOD";
            const cond =
              rawCond.toUpperCase() === "DAMAGED" ? ReturnCondition.DAMAGED : ReturnCondition.GOOD;
            const damageNote =
              body.damageNotes?.[assetId]?.trim() || body.damageReason?.trim() || undefined;
            return { assetId, condition: cond, damageNote };
          });

      for (const item of normalizedItems) {
        if (item.condition === ReturnCondition.DAMAGED && !item.damageNote) {
          return reply.status(400).send({
            error: `Damage description is required for ${item.assetId}.`,
          });
        }
      }

      const now = new Date();
      const expiresAt = new Date(now.getTime() + env.HANDOVER_TTL_MINUTES * 60_000);
      const token = generate128BitToken();
      const code = String(randomInt(100_000, 1_000_000));
      const codeHash = hashHandoverCode(code);
      const assetIds = normalizedItems.map((i) => i.assetId);

      try {
        const batch = await prisma.$transaction(async (tx) => {
          const employee = await tx.employee.findFirst({
            where: {
              OR: [
                { id: body.employeeId },
                { employeeId: { equals: body.employeeId, mode: "insensitive" } },
              ],
            },
          });
          if (!employee) {
            throw new ReturnRouteError(404, "Employee not found");
          }

          const assets = await tx.asset.findMany({
            where: { id: { in: assetIds } },
            select: { id: true, status: true, holderId: true },
          });

          if (assets.length !== assetIds.length) {
            throw new ReturnRouteError(404, "One or more assets were not found");
          }

          for (const a of assets) {
            if (a.status !== AssetStatus.ISSUED || a.holderId !== employee.id) {
              throw new ReturnRouteError(
                409,
                `Asset ${a.id} is not currently Issued to ${employee.name}.`,
              );
            }
          }

          const createdBatch = await tx.handoverBatch.create({
            data: {
              token,
              kind: HandoverKind.RETURN,
              codeHash,
              state: HandoverState.WAITING,
              createdAt: now,
              expiresAt,
              submittedName: employee.name,
              submittedEmployeeId: employee.employeeId,
              submittedDepartment: employee.department,
              submittedDesignation: employee.designation,
              submittedMobile: employee.mobile,
              items: {
                create: normalizedItems.map((item) => ({
                  assetId: item.assetId,
                  condition: item.condition,
                  damageNote: item.damageNote ?? null,
                  state: HandoverState.WAITING,
                })),
              },
            },
            include: { items: true },
          });

          await tx.activityLog.create({
            data: {
              action: "Return opened",
              assetId: assetIds.length === 1 ? assetIds[0] : null,
              assetRef: assetIds.join(", "),
              details: `Batch return opened for ${employee.name} (${assetIds.length} item${assetIds.length > 1 ? "s" : ""})`,
              actor: operator.name,
            },
          });

          return createdBatch;
        });

        eventBus.emit({
          event: "handover.opened",
          token: batch.token,
          assetId: assetIds[0]!,
          kind: HandoverKind.RETURN,
          state: batch.state,
          expiresAt: batch.expiresAt.toISOString(),
        });

        return reply.status(201).send({
          batchId: batch.id,
          token: batch.token,
          code,
          state: batch.state,
          expiresAt: batch.expiresAt.toISOString(),
          items: batch.items,
        });
      } catch (err) {
        if (err instanceof ReturnRouteError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  app.post(
    "/public/returns/verify",
    {
      config: {
        rateLimit: {
          max: env.LOGIN_RATE_LIMIT_MAX * 2,
          timeWindow: env.LOGIN_RATE_LIMIT_WINDOW_MS,
        },
      },
    },
    async (request, reply) => {
      const { token, code } = verifyBatchSchema.parse(request.body);
      const batch = await prisma.handoverBatch.findUnique({ where: { token } });

      if (!batch) {
        return reply.status(404).send({ ok: false, error: "none" });
      }
      if (batch.state === HandoverState.LOCKED) {
        return reply.status(423).send({ ok: false, error: "locked", attemptsRemaining: 0 });
      }
      if (batch.state !== HandoverState.WAITING && batch.state !== HandoverState.SCANNED) {
        return reply.status(404).send({ ok: false, error: "none" });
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
        const locked = nextAttempts >= 3;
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
        return reply
          .status(400)
          .send({ ok: false, error: "wrong", attemptsRemaining: 3 - nextAttempts });
      }

      if (batch.state === HandoverState.WAITING) {
        await prisma.$transaction(async (tx) => {
          await tx.handoverBatch.update({
            where: { id: batch.id },
            data: { state: HandoverState.SCANNED },
          });
          await tx.handoverItem.updateMany({
            where: { batchId: batch.id },
            data: { state: HandoverState.SCANNED },
          });
        });

        const firstItem = await prisma.handoverItem.findFirst({
          where: { batchId: batch.id },
          select: { assetId: true },
        });
        eventBus.emit({
          event: "handover.scanned",
          token: batch.token,
          assetId: firstItem?.assetId ?? "",
          kind: batch.kind,
          state: HandoverState.SCANNED,
          expiresAt: batch.expiresAt.toISOString(),
        });
      }

      setHandoverSessionCookie(reply, batch.token, env);
      return reply.status(200).send({ ok: true, token: batch.token });
    },
  );

  const getPublicReturnByToken = async (token: string, reply: FastifyReply) => {
    let batch = await prisma.handoverBatch.findUnique({
      where: { token },
      include: {
        items: {
          include: { asset: true },
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (!batch) {
      const handover = await prisma.handover.findUnique({
        where: { token },
        include: {
          batch: {
            include: {
              items: {
                include: { asset: true },
                orderBy: { createdAt: "asc" },
              },
            },
          },
          asset: { include: { holder: true } },
        },
      });
      if (handover?.batch) {
        batch = {
          ...handover.batch,
          token: handover.token,
          submittedName: handover.submittedName ?? handover.asset.holder?.name ?? null,
          submittedEmployeeId:
            handover.submittedEmployeeId ?? handover.asset.holder?.employeeId ?? null,
          submittedDepartment:
            handover.submittedDepartment ?? handover.asset.holder?.department ?? null,
          submittedMobile: handover.submittedMobile ?? handover.asset.holder?.mobile ?? null,
        };
      }
    }

    if (!batch) {
      return reply.status(404).send({ error: "Return handover not found" });
    }

    return {
      id: batch.id,
      token: batch.token,
      kind: batch.kind,
      state: batch.state,
      expiresAt: batch.expiresAt.toISOString(),
      employee: {
        name: batch.submittedName ?? "",
        employeeId: batch.submittedEmployeeId ?? "",
        department: batch.submittedDepartment ?? "",
        mobile: maskNumber(batch.submittedMobile) ?? "",
      },
      items: batch.items.map((item) => ({
        id: item.id,
        assetId: item.assetId,
        condition: item.condition,
        damageNote: item.damageNote,
        state: item.state,
        asset: maskAssetResponse(item.asset),
      })),
    };
  };

  app.get("/public/returns/session", async (request, reply) => {
    const token = readHandoverTokenFromCookie(request, env);
    if (!token) {
      return reply.status(401).send({ error: "Handover session missing or expired" });
    }
    return getPublicReturnByToken(token, reply);
  });

  app.get("/public/returns/:token", async (request, reply) => {
    const { token } = tokenParamSchema.parse(request.params);
    return getPublicReturnByToken(token, reply);
  });

  const confirmPublicReturnByToken = async (token: string, reply: FastifyReply) => {
    const now = new Date();
    let batch = await prisma.handoverBatch.findUnique({
      where: { token },
      include: { items: { select: { assetId: true } } },
    });
    let linkedHandoverToken = token;

    if (!batch) {
      const handover = await prisma.handover.findUnique({
        where: { token },
        include: {
          batch: {
            include: { items: { select: { assetId: true } } },
          },
        },
      });
      if (handover?.batch) {
        batch = handover.batch;
        linkedHandoverToken = handover.token;
      }
    }

    if (!batch) {
      return reply.status(404).send({ error: "Return handover not found" });
    }
    if (batch.expiresAt.getTime() <= now.getTime()) {
      await prisma.handoverBatch.updateMany({
        where: {
          id: batch.id,
          state: { in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.FILLED] },
        },
        data: { state: HandoverState.EXPIRED },
      });
      return reply.status(410).send({ error: "Return handover has expired." });
    }

    const claimed = await prisma.$transaction(async (tx) => {
      const res = await tx.handoverBatch.updateMany({
        where: {
          id: batch.id,
          state: { in: [HandoverState.WAITING, HandoverState.SCANNED] },
          expiresAt: { gt: now },
        },
        data: {
          state: HandoverState.FILLED,
          submittedAt: now,
        },
      });
      if (res.count === 0) return false;
      await tx.handoverItem.updateMany({
        where: { batchId: batch.id },
        data: { state: HandoverState.FILLED },
      });
      await tx.handover.updateMany({
        where: {
          batchId: batch.id,
          state: { in: [HandoverState.WAITING, HandoverState.SCANNED] },
        },
        data: {
          state: HandoverState.FILLED,
          submittedAt: now,
        },
      });
      return true;
    });

    if (!claimed) {
      return reply.status(409).send({ error: "Return handover was already confirmed or closed." });
    }

    eventBus.emit({
      event: "handover.submitted",
      token: linkedHandoverToken,
      assetId: batch.items[0]?.assetId ?? "",
      kind: HandoverKind.RETURN,
      state: HandoverState.FILLED,
      expiresAt: batch.expiresAt.toISOString(),
    });

    return reply.status(200).send({ ok: true, state: HandoverState.FILLED });
  };

  app.post(
    "/public/returns/session/confirm",
    {
      config: {
        rateLimit: {
          max: env.LOGIN_RATE_LIMIT_MAX * 2,
          timeWindow: env.LOGIN_RATE_LIMIT_WINDOW_MS,
        },
      },
    },
    async (request, reply) => {
      const token = readHandoverTokenFromCookie(request, env);
      if (!token) {
        return reply.status(401).send({ error: "Handover session missing or expired" });
      }
      return confirmPublicReturnByToken(token, reply);
    },
  );

  app.post(
    "/public/returns/:token/confirm",
    {
      config: {
        rateLimit: {
          max: env.LOGIN_RATE_LIMIT_MAX * 2,
          timeWindow: env.LOGIN_RATE_LIMIT_WINDOW_MS,
        },
      },
    },
    async (request, reply) => {
      const { token } = tokenParamSchema.parse(request.params);
      return confirmPublicReturnByToken(token, reply);
    },
  );

  app.post(
    "/returns/:id/approve",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = batchParamSchema.parse(request.params);
      const operator = request.operator!;
      const now = new Date();

      try {
        const result = await prisma.$transaction(async (tx) => {
          const batch = await tx.handoverBatch.findFirst({
            where: { OR: [{ id }, { token: id }] },
            include: { items: true },
          });

          if (!batch) {
            throw new ReturnRouteError(404, "Return batch not found");
          }

          if (
            batch.expiresAt.getTime() <= now.getTime() &&
            (batch.state === HandoverState.WAITING ||
              batch.state === HandoverState.SCANNED ||
              batch.state === HandoverState.FILLED)
          ) {
            await tx.handoverBatch.update({
              where: { id: batch.id },
              data: { state: HandoverState.EXPIRED },
            });
            throw new ReturnRouteError(410, "Return batch has expired.");
          }

          const claimed = await tx.handoverBatch.updateMany({
            where: {
              id: batch.id,
              state: HandoverState.FILLED,
              expiresAt: { gt: now },
            },
            data: {
              state: HandoverState.APPROVED,
              approvedBy: operator.name,
            },
          });

          if (claimed.count === 0) {
            throw new ReturnRouteError(409, "Return batch is not ready for approval.");
          }

          await tx.handoverItem.updateMany({
            where: { batchId: batch.id },
            data: { state: HandoverState.APPROVED },
          });

          const returnedAssets = [];
          const who = batch.submittedName ?? "employee";

          for (const item of batch.items) {
            const cond = item.condition ?? ReturnCondition.GOOD;
            const targetStatus =
              cond === ReturnCondition.DAMAGED ? AssetStatus.DAMAGED : AssetStatus.AVAILABLE;

            const updatedCount = await tx.asset.updateMany({
              where: { id: item.assetId, status: AssetStatus.ISSUED },
              data: {
                status: targetStatus,
                ...(targetStatus === AssetStatus.AVAILABLE
                  ? { holderId: null, issuedAt: null, dueDate: null }
                  : {}),
              },
            });

            if (updatedCount.count === 0) {
              throw new ReturnRouteError(409, `Asset ${item.assetId} is no longer Issued.`);
            }

            await tx.assignment.updateMany({
              where: { assetId: item.assetId, returnedAt: null },
              data: {
                returnedAt: now,
                ...(cond === ReturnCondition.DAMAGED ? { damagedAt: now } : {}),
                condition: cond,
                note: item.damageNote
                  ? `Confirmed by employee: ${item.damageNote}`
                  : "Confirmed by the employee",
              },
            });

            await tx.activityLog.create({
              data: {
                action: "Returned",
                assetId: item.assetId,
                assetRef: item.assetId,
                details:
                  cond === ReturnCondition.DAMAGED
                    ? `Returned damaged by ${who}. ${item.damageNote ?? ""}`.trim()
                    : `Returned by ${who}. Confirmed by the employee`,
                actor: operator.name,
              },
            });

            const freshAsset = await tx.asset.findUniqueOrThrow({ where: { id: item.assetId } });
            returnedAssets.push(maskAssetResponse(freshAsset));
          }

          return { batchId: batch.id, token: batch.token, returnedAssets };
        });

        eventBus.emit({
          event: "handover.approved",
          token: result.token,
          assetId: result.returnedAssets[0]?.id ?? "",
          kind: HandoverKind.RETURN,
          state: HandoverState.APPROVED,
        });

        return reply.status(200).send({
          ok: true,
          batchId: result.batchId,
          assets: result.returnedAssets,
        });
      } catch (err) {
        if (err instanceof ReturnRouteError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  app.post(
    "/returns/:id/reject",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = batchParamSchema.parse(request.params);
      const body = z
        .object({ reason: z.string().trim().max(500).default("Rejected by operator") })
        .parse(request.body ?? {});
      const operator = request.operator!;

      const batch = await prisma.handoverBatch.findFirst({
        where: { OR: [{ id }, { token: id }] },
        include: { items: { select: { assetId: true } } },
      });
      if (!batch) {
        return reply.status(404).send({ error: "Return batch not found" });
      }

      await prisma.$transaction(async (tx) => {
        await tx.handoverBatch.update({
          where: { id: batch.id },
          data: { state: HandoverState.REJECTED, rejectReason: body.reason },
        });
        await tx.handoverItem.updateMany({
          where: { batchId: batch.id },
          data: { state: HandoverState.REJECTED },
        });
        await tx.activityLog.create({
          data: {
            action: "Handover rejected",
            assetId: batch.items.length === 1 ? batch.items[0]!.assetId : null,
            assetRef: batch.items.map((i) => i.assetId).join(", ") || "—",
            details: `${batch.submittedName ?? "Employee"}: ${body.reason}`,
            actor: operator.name,
          },
        });
      });

      eventBus.emit({
        event: "handover.rejected",
        token: batch.token,
        assetId: batch.items[0]?.assetId ?? "",
        kind: HandoverKind.RETURN,
        state: HandoverState.REJECTED,
        expiresAt: batch.expiresAt.toISOString(),
      });

      return reply.status(200).send({ ok: true, batchId: batch.id });
    },
  );

  // Operator chase (log call or resend WhatsApp reminder)
  app.post(
    "/assets/:id/chase",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = assetParamSchema.parse(request.params);
      const { mode, note } = chaseBodySchema.parse(request.body ?? {});
      const operator = request.operator!;

      const asset = await prisma.asset.findUnique({
        where: { id },
        include: { holder: { select: { id: true, name: true, optedOut: true } } },
      });

      if (!asset) {
        return reply.status(404).send({ error: "Asset not found" });
      }

      if (mode === "whatsapp") {
        if (!asset.holder) {
          return reply.status(409).send({ error: "Asset has no current holder." });
        }

        const now = new Date();
        const settings = await getLadderSettings(prisma);
        const daysPastDue = asset.dueDate
          ? Math.floor((now.getTime() - asset.dueDate.getTime()) / DAY_MS)
          : 0;
        const template: NotificationTemplateName =
          daysPastDue >= settings.unreturnedDays
            ? "overdue_14d"
            : daysPastDue >= settings.notRespondingDays
              ? "overdue_7d"
              : daysPastDue >= settings.secondReminderDays
                ? "overdue_3d"
                : "due_reminder";

        try {
          const outcome = await notificationService.sendToEmployee({
            employeeId: asset.holder.id,
            assetId: asset.id,
            template,
            params: {
              assetId: asset.id,
              dueDate: asset.dueDate ? asset.dueDate.toISOString().slice(0, 10) : "today",
              note,
            },
            actor: operator.name,
            now,
          });
          return reply.status(200).send({
            ok: true,
            mode,
            assetId: asset.id,
            notification: outcome,
          });
        } catch (err) {
          if (err instanceof NotificationRuleError) {
            return reply.status(err.statusCode).send({ error: err.message });
          }
          throw err;
        }
      }

      await prisma.activityLog.create({
        data: {
          action: "Chased",
          assetId: asset.id,
          assetRef: asset.id,
          details: `Call attempt logged by operator${note ? `: ${note}` : ""}`,
          actor: operator.name,
        },
      });

      return reply.status(200).send({ ok: true, mode, assetId: asset.id });
    },
  );

  // Operator return-without-employee -> generates department head one-tap confirmation capability link
  app.post(
    "/assets/:id/return-without-employee",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = assetParamSchema.parse(request.params);
      const { reason } = returnWithoutEmployeeBodySchema.parse(request.body);
      const operator = request.operator!;

      const asset = await prisma.asset.findUnique({
        where: { id },
        select: { id: true, status: true, holderId: true, department: true },
      });

      if (!asset) {
        return reply.status(404).send({ error: "Asset not found" });
      }
      if (asset.status !== AssetStatus.ISSUED) {
        return reply.status(409).send({ error: "Only Issued assets can be returned." });
      }

      const rawToken = generate128BitToken();
      const expiresAt = new Date(Date.now() + 7 * 86_400_000);

      await prisma.$transaction(async (tx) => {
        await tx.capabilityToken.create({
          data: {
            tokenHash: sha256Hex(rawToken),
            scope: CapabilityScope.DEPT_HEAD_CONFIRM,
            employeeId: asset.holderId,
            assetId: asset.id,
            expiresAt,
            metadata: {
              reason,
              requestedBy: operator.name,
            },
          },
        });

        await tx.activityLog.create({
          data: {
            action: "Return confirmation requested",
            assetId: asset.id,
            assetRef: asset.id,
            details: `Department head one-tap return confirmation requested. Reason: ${reason}`,
            actor: operator.name,
          },
        });
      });

      const confirmUrl = `${env.APP_URL.replace(/\/$/, "")}/dept-head/confirm?token=${encodeURIComponent(rawToken)}`;

      return reply.status(201).send({
        ok: true,
        token: rawToken,
        confirmUrl,
        expiresAt: expiresAt.toISOString(),
      });
    },
  );

  // Public department-head one-tap confirmation endpoint
  app.post("/public/dept-head/confirm/:token", async (request, reply) => {
    const { token } = tokenParamSchema.parse(request.params);
    const tokenHash = sha256Hex(token);
    const now = new Date();

    try {
      const result = await prisma.$transaction(async (tx) => {
        const cap = await tx.capabilityToken.findUnique({
          where: { tokenHash },
          include: { employee: { select: { name: true, department: true } } },
        });

        if (!cap || cap.scope !== CapabilityScope.DEPT_HEAD_CONFIRM) {
          throw new ReturnRouteError(404, "Confirmation link not found");
        }
        if (cap.revokedAt !== null || cap.usedAt !== null) {
          throw new ReturnRouteError(409, "Confirmation link has already been used or revoked.");
        }
        if (cap.expiresAt.getTime() <= now.getTime()) {
          throw new ReturnRouteError(410, "Confirmation link has expired.");
        }
        if (!cap.assetId) {
          throw new ReturnRouteError(400, "Confirmation link has no associated asset.");
        }

        const claimed = await tx.capabilityToken.updateMany({
          where: { id: cap.id, usedAt: null, revokedAt: null },
          data: { usedAt: now },
        });
        if (claimed.count === 0) {
          throw new ReturnRouteError(409, "Confirmation link already used.");
        }

        const assetUpdated = await tx.asset.updateMany({
          where: { id: cap.assetId, status: AssetStatus.ISSUED },
          data: {
            status: AssetStatus.AVAILABLE,
            holderId: null,
            issuedAt: null,
            dueDate: null,
          },
        });
        if (assetUpdated.count === 0) {
          throw new ReturnRouteError(409, "Asset is no longer Issued.");
        }

        const meta = (cap.metadata ?? {}) as { reason?: string };
        const reason = meta.reason ?? "Confirmed by department head";

        await tx.assignment.updateMany({
          where: { assetId: cap.assetId, returnedAt: null },
          data: {
            returnedAt: now,
            condition: ReturnCondition.GOOD,
            note: `Department head confirmed return: ${reason}`,
          },
        });

        await tx.activityLog.create({
          data: {
            action: "Returned",
            assetId: cap.assetId,
            assetRef: cap.assetId,
            details: `Returned without employee (confirmed by ${cap.employee?.department ?? "Department"} head). ${reason}`,
            actor: "Department head",
          },
        });

        const asset = await tx.asset.findUniqueOrThrow({ where: { id: cap.assetId } });
        return maskAssetResponse(asset);
      });

      return reply.status(200).send({ ok: true, asset: result });
    } catch (err) {
      if (err instanceof ReturnRouteError) {
        return reply.status(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  // Suspension request draft (drafts only, never suspends or deactivates)
  app.post(
    "/assets/:id/suspension-draft",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = assetParamSchema.parse(request.params);
      const { reason } = suspensionDraftBodySchema.parse(request.body);
      const operator = request.operator!;

      const asset = await prisma.asset.findUnique({
        where: { id },
        select: { id: true, holderId: true },
      });

      if (!asset) {
        return reply.status(404).send({ error: "Asset not found" });
      }
      if (!asset.holderId) {
        return reply.status(409).send({ error: "Asset has no current holder." });
      }

      const draft = await prisma.$transaction(async (tx) => {
        const created = await tx.suspensionDraft.create({
          data: {
            assetId: asset.id,
            employeeId: asset.holderId!,
            reason,
            status: "DRAFT",
            createdBy: operator.name,
          },
        });

        await tx.activityLog.create({
          data: {
            action: "Suspension draft created",
            assetId: asset.id,
            assetRef: asset.id,
            details: `Draft suspension request prepared (for review only): ${reason}`,
            actor: operator.name,
          },
        });

        return created;
      });

      return reply.status(201).send({ ok: true, draft });
    },
  );

  app.get(
    "/suspension-drafts",
    {
      preHandler: [requireOperator],
    },
    async () => {
      const drafts = await prisma.suspensionDraft.findMany({
        include: {
          asset: true,
          employee: { select: { id: true, name: true, employeeId: true, department: true } },
        },
        orderBy: { createdAt: "desc" },
      });

      return {
        drafts: drafts.map((d) => ({
          id: d.id,
          assetId: d.assetId,
          employeeId: d.employeeId,
          reason: d.reason,
          status: d.status,
          createdBy: d.createdBy,
          createdAt: d.createdAt.toISOString(),
          asset: maskAssetResponse(d.asset),
          employee: d.employee,
        })),
      };
    },
  );

  // Configurable return ladder settings
  app.get(
    "/settings/ladder",
    {
      preHandler: [requireOperator],
    },
    async () => {
      const settings = await getLadderSettings(prisma);
      return { settings };
    },
  );

  app.put(
    "/settings/ladder",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request) => {
      const settings = ladderSettingsSchema.parse(request.body);
      const operator = request.operator!;

      await prisma.$transaction(async (tx) => {
        await tx.setting.upsert({
          where: { key: LADDER_SETTING_KEY },
          update: { value: settings },
          create: { key: LADDER_SETTING_KEY, value: settings },
        });

        await tx.activityLog.create({
          data: {
            action: "Settings updated",
            assetRef: "—",
            details: `Return ladder thresholds updated (due=${settings.dueDaysOffset}d, +${settings.secondReminderDays}d, +${settings.notRespondingDays}d, +${settings.unreturnedDays}d)`,
            actor: operator.name,
          },
        });
      });

      return { ok: true, settings };
    },
  );
}
