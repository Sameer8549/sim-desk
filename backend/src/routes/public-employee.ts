import {
  AssetStatus,
  CapabilityScope,
  ExtensionStatus,
  HandoverKind,
  HandoverState,
  ReminderStage,
  ReturnCondition,
  type PrismaClient,
} from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Env } from "../config/env.js";
import { generate128BitToken, hashHandoverCode, sha256Hex } from "../lib/crypto.js";
import type { HandoverEventBus } from "../lib/events.js";
import { computeDaysHeld, computeLadderStatus, DAY_MS, getLadderSettings } from "../lib/ladder.js";
import { maskAssetResponse, maskNumber } from "../lib/masking.js";
import { makeRequireOperator, requireCsrf } from "../lib/session-guard.js";

class PublicEmployeeError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

const tokenParamSchema = z.object({
  token: z.string().trim().min(1).max(128),
});

const employeeParamSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

const issueLinkBodySchema = z.object({
  scope: z.enum(["EMPLOYEE_ITEMS", "REMINDER"]).default("EMPLOYEE_ITEMS"),
  assetId: z.string().trim().max(64).optional(),
  reminderId: z.string().trim().max(64).optional(),
  expiresDays: z.coerce.number().int().min(1).max(30).default(7),
});

const reportItemBodySchema = z.object({
  assetId: z.string().trim().min(1).max(64),
  reason: z.enum(["Lost", "Stolen", "Damaged", "Not working"]),
  note: z.string().trim().max(500).optional(),
});

const employeeReturnBodySchema = z.object({
  items: z
    .array(
      z.object({
        assetId: z.string().trim().min(1).max(64),
        condition: z.enum(["GOOD", "DAMAGED", "Good", "Damaged"]).default("GOOD"),
        damageNote: z.string().trim().max(500).optional(),
      }),
    )
    .min(1),
});

const extensionBodySchema = z.object({
  requestedDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format"),
  reason: z.string().trim().min(1, "A reason is required").max(500),
});

function reminderStageToStateKey(stage: ReminderStage, extensionStatus: ExtensionStatus | null) {
  if (extensionStatus === ExtensionStatus.PENDING) return "extension";
  switch (stage) {
    case ReminderStage.DUE:
      return "due";
    case ReminderStage.OVERDUE_3D:
      return "overdue";
    case ReminderStage.NOT_RESPONDING_7D:
      return "not-responding";
    case ReminderStage.UNRETURNED_14D:
      return "unreturned";
  }
}

async function resolveCapabilityToken(
  prisma: PrismaClient,
  rawToken: string,
  allowedScopes: CapabilityScope[],
) {
  const tokenHash = sha256Hex(rawToken);
  const cap = await prisma.capabilityToken.findUnique({
    where: { tokenHash },
    include: {
      employee: {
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

  if (!cap || !allowedScopes.includes(cap.scope)) {
    throw new PublicEmployeeError(404, "This self-service link was not found.");
  }
  if (cap.revokedAt) {
    throw new PublicEmployeeError(410, "This self-service link has been revoked.");
  }
  if (cap.expiresAt.getTime() <= Date.now()) {
    throw new PublicEmployeeError(410, "This self-service link has expired.");
  }
  if (!cap.employee) {
    throw new PublicEmployeeError(404, "Employee record no longer exists.");
  }

  return cap as typeof cap & { employee: NonNullable<typeof cap.employee> };
}

/** Registers operator self-service capability link issuance and public employee capability routes. */
export async function registerPublicEmployeeRoutes(
  app: FastifyInstance,
  deps: { prisma: PrismaClient; env: Env; eventBus: HandoverEventBus },
): Promise<void> {
  const { prisma, env, eventBus } = deps;
  const requireOperator = makeRequireOperator(prisma);

  app.post(
    "/employees/:id/self-service-link",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = employeeParamSchema.parse(request.params);
      const body = issueLinkBodySchema.parse(request.body ?? {});

      const employee = await prisma.employee.findFirst({
        where: { OR: [{ id }, { employeeId: id }] },
        select: { id: true, name: true },
      });
      if (!employee) {
        return reply.status(404).send({ error: "Employee not found" });
      }

      const rawToken = generate128BitToken();
      const expiresAt = new Date(Date.now() + body.expiresDays * DAY_MS);
      const scope =
        body.scope === "REMINDER" ? CapabilityScope.REMINDER : CapabilityScope.EMPLOYEE_ITEMS;

      await prisma.capabilityToken.create({
        data: {
          tokenHash: sha256Hex(rawToken),
          scope,
          employeeId: employee.id,
          assetId: body.assetId ?? null,
          reminderId: body.reminderId ?? null,
          expiresAt,
        },
      });

      const base = env.APP_URL.replace(/\/$/, "");
      const pagePath =
        scope === CapabilityScope.REMINDER
          ? `/employee-reminders/index.html?token=${encodeURIComponent(rawToken)}`
          : `/employee-items/index.html?token=${encodeURIComponent(rawToken)}`;

      return reply.status(201).send({
        token: rawToken,
        scope,
        expiresAt: expiresAt.toISOString(),
        url: `${base}${pagePath}`,
      });
    },
  );

  app.get("/public/employee-items/:token", async (request, reply) => {
    const { token } = tokenParamSchema.parse(request.params);
    try {
      const cap = await resolveCapabilityToken(prisma, token, [
        CapabilityScope.EMPLOYEE_ITEMS,
        CapabilityScope.REMINDER,
      ]);
      const now = new Date();
      const settings = await getLadderSettings(prisma);

      const assets = await prisma.asset.findMany({
        where: {
          holderId: cap.employee.id,
          status: AssetStatus.ISSUED,
        },
        orderBy: { dueDate: "asc" },
      });

      const items = assets.map((asset) => {
        const masked = maskAssetResponse(asset);
        const ladderStatus = computeLadderStatus(asset.dueDate, now, settings);
        return {
          ...masked,
          daysHeld: computeDaysHeld(asset.issuedAt, asset.registeredAt, now),
          ladderStatus,
        };
      });

      const overdueCount = items.filter(
        (i) =>
          i.ladderStatus === "Overdue" ||
          i.ladderStatus === "Not responding" ||
          i.ladderStatus === "Unreturned",
      ).length;

      return {
        employee: {
          id: cap.employee.id,
          name: cap.employee.name,
          employeeId: cap.employee.employeeId,
          department: cap.employee.department,
          mobile: maskNumber(cap.employee.mobile) ?? "",
        },
        heldCount: items.length,
        overdueCount,
        items,
      };
    } catch (err) {
      if (err instanceof PublicEmployeeError) {
        return reply.status(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  app.post("/public/employee-items/:token/report", async (request, reply) => {
    const { token } = tokenParamSchema.parse(request.params);
    const body = reportItemBodySchema.parse(request.body);

    try {
      const cap = await resolveCapabilityToken(prisma, token, [
        CapabilityScope.EMPLOYEE_ITEMS,
        CapabilityScope.REMINDER,
      ]);

      const now = new Date();
      const nextStatus =
        body.reason === "Lost" || body.reason === "Stolen" ? AssetStatus.LOST : AssetStatus.DAMAGED;
      const reasonText = body.note?.trim() ? `${body.reason}: ${body.note.trim()}` : body.reason;

      const updatedAsset = await prisma.$transaction(async (tx) => {
        const asset = await tx.asset.findUnique({ where: { id: body.assetId } });
        if (!asset || asset.holderId !== cap.employee.id || asset.status !== AssetStatus.ISSUED) {
          throw new PublicEmployeeError(409, "Only items currently issued to you can be reported.");
        }

        const updated = await tx.asset.update({
          where: { id: asset.id },
          data: { status: nextStatus },
        });

        await tx.assignment.updateMany({
          where: {
            assetId: asset.id,
            returnedAt: null,
            lostAt: null,
            damagedAt: null,
          },
          data: nextStatus === AssetStatus.LOST ? { lostAt: now } : { damagedAt: now },
        });

        await tx.activityLog.create({
          data: {
            action: "Status changed",
            assetId: asset.id,
            assetRef: asset.id,
            details: `Issued to ${nextStatus === AssetStatus.LOST ? "Lost" : "Damaged"} (reported by ${cap.employee.name}). ${reasonText}`,
            actor: cap.employee.name,
          },
        });

        return updated;
      });

      return reply.status(200).send({
        ok: true,
        asset: maskAssetResponse(updatedAsset),
      });
    } catch (err) {
      if (err instanceof PublicEmployeeError) {
        return reply.status(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  app.post("/public/employee-items/:token/return", async (request, reply) => {
    const { token } = tokenParamSchema.parse(request.params);
    const body = employeeReturnBodySchema.parse(request.body);

    try {
      const cap = await resolveCapabilityToken(prisma, token, [
        CapabilityScope.EMPLOYEE_ITEMS,
        CapabilityScope.REMINDER,
      ]);

      const now = new Date();
      const expiresAt = new Date(now.getTime() + env.HANDOVER_TTL_MINUTES * 60_000);
      const batchToken = generate128BitToken();
      const codeHash = hashHandoverCode("000000");

      const batch = await prisma.$transaction(async (tx) => {
        const assetIds = body.items.map((i) => i.assetId);
        const assets = await tx.asset.findMany({
          where: { id: { in: assetIds } },
          select: { id: true, holderId: true, status: true },
        });
        if (assets.length !== assetIds.length) {
          throw new PublicEmployeeError(404, "One or more selected items were not found.");
        }
        for (const a of assets) {
          if (a.holderId !== cap.employee.id || a.status !== AssetStatus.ISSUED) {
            throw new PublicEmployeeError(409, `Item ${a.id} is not currently issued to you.`);
          }
        }

        const created = await tx.handoverBatch.create({
          data: {
            token: batchToken,
            kind: HandoverKind.RETURN,
            codeHash,
            state: HandoverState.FILLED,
            createdAt: now,
            expiresAt,
            submittedAt: now,
            submittedName: cap.employee.name,
            submittedEmployeeId: cap.employee.employeeId,
            submittedDepartment: cap.employee.department,
            submittedDesignation: cap.employee.designation,
            submittedMobile: cap.employee.mobile,
            items: {
              create: body.items.map((item) => ({
                assetId: item.assetId,
                condition:
                  item.condition.toUpperCase() === "DAMAGED"
                    ? ReturnCondition.DAMAGED
                    : ReturnCondition.GOOD,
                damageNote: item.damageNote?.trim() || null,
                state: HandoverState.FILLED,
              })),
            },
          },
          include: { items: true },
        });

        await tx.activityLog.create({
          data: {
            action: "Return requested",
            assetId: assetIds.length === 1 ? assetIds[0] : null,
            assetRef: assetIds.join(", "),
            details: `${cap.employee.name} submitted self-service return for ${assetIds.length} item${assetIds.length > 1 ? "s" : ""}`,
            actor: cap.employee.name,
          },
        });

        return created;
      });

      eventBus.emit({
        event: "handover.submitted",
        token: batch.token,
        assetId: body.items[0]!.assetId,
        kind: HandoverKind.RETURN,
        state: HandoverState.FILLED,
        expiresAt: batch.expiresAt.toISOString(),
      });

      return reply.status(201).send({
        ok: true,
        batchId: batch.id,
        token: batch.token,
        state: batch.state,
        expiresAt: batch.expiresAt.toISOString(),
      });
    } catch (err) {
      if (err instanceof PublicEmployeeError) {
        return reply.status(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  app.get("/public/employee-reminders/:token", async (request, reply) => {
    const { token } = tokenParamSchema.parse(request.params);
    try {
      const cap = await resolveCapabilityToken(prisma, token, [
        CapabilityScope.REMINDER,
        CapabilityScope.EMPLOYEE_ITEMS,
      ]);

      const reminder = cap.reminderId
        ? await prisma.reminder.findUnique({
            where: { id: cap.reminderId },
            include: { asset: true },
          })
        : await prisma.reminder.findFirst({
            where: {
              employeeId: cap.employee.id,
              ...(cap.assetId ? { assetId: cap.assetId } : {}),
            },
            include: { asset: true },
            orderBy: { createdAt: "desc" },
          });

      if (!reminder) {
        throw new PublicEmployeeError(404, "Reminder details were not found.");
      }

      return {
        employee: {
          id: cap.employee.id,
          name: cap.employee.name,
          employeeId: cap.employee.employeeId,
          department: cap.employee.department,
        },
        reminder: {
          id: reminder.id,
          stage: reminder.stage,
          stateKey: reminderStageToStateKey(reminder.stage, reminder.extensionStatus),
          dueDate: reminder.dueDate.toISOString(),
          extensionRequestedDate: reminder.extensionRequestedDate,
          extensionReason: reminder.extensionReason,
          extensionStatus: reminder.extensionStatus,
        },
        asset: maskAssetResponse(reminder.asset),
      };
    } catch (err) {
      if (err instanceof PublicEmployeeError) {
        return reply.status(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  app.post("/public/employee-reminders/:token/extension", async (request, reply) => {
    const { token } = tokenParamSchema.parse(request.params);
    const body = extensionBodySchema.parse(request.body);

    try {
      const cap = await resolveCapabilityToken(prisma, token, [
        CapabilityScope.REMINDER,
        CapabilityScope.EMPLOYEE_ITEMS,
      ]);

      const reminder = cap.reminderId
        ? await prisma.reminder.findUnique({ where: { id: cap.reminderId } })
        : await prisma.reminder.findFirst({
            where: {
              employeeId: cap.employee.id,
              ...(cap.assetId ? { assetId: cap.assetId } : {}),
            },
            orderBy: { createdAt: "desc" },
          });

      if (!reminder) {
        throw new PublicEmployeeError(404, "Reminder not found.");
      }

      const updated = await prisma.$transaction(async (tx) => {
        const row = await tx.reminder.update({
          where: { id: reminder.id },
          data: {
            extensionRequestedDate: body.requestedDate,
            extensionReason: body.reason,
            extensionStatus: ExtensionStatus.PENDING,
          },
        });

        await tx.activityLog.create({
          data: {
            action: "Extension requested",
            assetId: reminder.assetId,
            assetRef: reminder.assetId,
            details: `${cap.employee.name} requested return extension until ${body.requestedDate}: ${body.reason}`,
            actor: cap.employee.name,
          },
        });

        return row;
      });

      return reply.status(200).send({
        ok: true,
        reminder: {
          id: updated.id,
          extensionRequestedDate: updated.extensionRequestedDate,
          extensionReason: updated.extensionReason,
          extensionStatus: updated.extensionStatus,
        },
      });
    } catch (err) {
      if (err instanceof PublicEmployeeError) {
        return reply.status(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });
}
