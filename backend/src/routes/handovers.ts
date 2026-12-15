import {
  AssetStatus,
  HandoverKind,
  HandoverState,
  ReturnCondition,
  TransferState,
  type Prisma,
  type PrismaClient,
} from "@prisma/client";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { OutgoingHttpHeaders } from "node:http";
import { randomInt } from "node:crypto";
import { z } from "zod";
import type { Env } from "../config/env.js";
import { expireStaleHandovers } from "../jobs/handover-expiry.js";
import { generate128BitToken, hashHandoverCode } from "../lib/crypto.js";
import { formatSseFrame, type HandoverEventBus } from "../lib/events.js";
import { readHandoverTokenFromCookie } from "../lib/handover-session.js";
import { maskAssetResponse, maskNumber } from "../lib/masking.js";
import { makeRequireOperator, requireCsrf } from "../lib/session-guard.js";

const DAY_MS = 86_400_000;

class HandoverConflictError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

const openHandoverBodySchema = z.object({
  assetId: z.string().trim().min(1).max(64),
  kind: z
    .enum(["ISSUE", "RETURN", "issue", "return"])
    .default("ISSUE")
    .transform((v) => (v.toUpperCase() === "RETURN" ? HandoverKind.RETURN : HandoverKind.ISSUE)),
  condition: z.enum(["GOOD", "DAMAGED"]).optional(),
  damageNote: z.string().trim().max(500).optional(),
});

const listHandoversQuerySchema = z.object({
  open: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  assetId: z.string().trim().min(1).max(64).optional(),
});

const handoverParamSchema = z.object({
  id: z.string().trim().min(1).max(128),
});

const tokenParamSchema = z.object({
  token: z.string().trim().min(1).max(128),
});

const rejectBodySchema = z.object({
  reason: z.string().trim().min(1, "Rejection reason is required").max(500),
});

const submitEmployeeBodySchema = z.object({
  name: z.string().trim().min(1, "Full name is required").max(120),
  employeeId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{3,24}$/, "Use letters, numbers and dashes only."),
  department: z.string().trim().min(1, "Choose your department.").max(80),
  designation: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  mobile: z
    .string()
    .trim()
    .regex(/^\d{10}$/, "Enter a 10-digit mobile number."),
});

const submitReleaseBodySchema = z.object({
  confirmRelease: z.literal(true),
});

const openTransferBodySchema = z.object({
  assetId: z.string().trim().min(1).max(64),
});

const transferParamSchema = z.object({
  id: z.string().trim().min(1).max(128),
});

const HOLDER_SELECT = {
  id: true,
  name: true,
  employeeId: true,
  department: true,
  designation: true,
  mobile: true,
} as const;

function generateSixDigitCode(): string {
  return String(randomInt(100_000, 1_000_000));
}

function serializeOperatorHandover(h: {
  id: string;
  token: string;
  assetId: string;
  kind: HandoverKind;
  state: HandoverState;
  attempts: number;
  createdAt: Date;
  expiresAt: Date;
  submittedAt: Date | null;
  submittedName: string | null;
  submittedEmployeeId: string | null;
  submittedDepartment: string | null;
  submittedDesignation: string | null;
  submittedMobile: string | null;
  rejectReason: string | null;
  approvedBy: string | null;
  asset?: Parameters<typeof maskAssetResponse>[0] | null;
}) {
  return {
    id: h.id,
    token: h.token,
    assetId: h.assetId,
    kind: h.kind,
    state: h.state,
    attempts: h.attempts,
    createdAt: h.createdAt.toISOString(),
    expiresAt: h.expiresAt.toISOString(),
    submittedAt: h.submittedAt ? h.submittedAt.toISOString() : null,
    person: h.submittedName
      ? {
          name: h.submittedName,
          employeeId: h.submittedEmployeeId ?? "",
          department: h.submittedDepartment ?? "",
          designation: h.submittedDesignation ?? undefined,
          mobile: maskNumber(h.submittedMobile) ?? "",
        }
      : undefined,
    rejectReason: h.rejectReason,
    approvedBy: h.approvedBy,
    ...(h.asset ? { asset: maskAssetResponse(h.asset) } : {}),
  };
}

async function upsertEmployeeFromSubmission(
  tx: Prisma.TransactionClient,
  input: {
    name: string;
    employeeId: string;
    department: string;
    designation: string | null;
    mobile: string;
  },
) {
  const dept = await tx.department.findUnique({
    where: { name: input.department },
    select: { id: true },
  });

  const existing = await tx.employee.findFirst({
    where: {
      employeeId: { equals: input.employeeId, mode: "insensitive" },
    },
  });

  if (existing) {
    return tx.employee.update({
      where: { id: existing.id },
      data: {
        name: input.name,
        department: input.department,
        departmentId: dept?.id ?? null,
        designation: input.designation,
        mobile: input.mobile,
      },
    });
  }

  return tx.employee.create({
    data: {
      name: input.name,
      employeeId: input.employeeId,
      department: input.department,
      departmentId: dept?.id ?? null,
      designation: input.designation,
      mobile: input.mobile,
    },
  });
}

function writeSseHeaders(reply: FastifyReply) {
  const existingHeaders = reply.getHeaders();
  const headers: OutgoingHttpHeaders = {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  };
  for (const [k, v] of Object.entries(existingHeaders)) {
    if (v !== undefined) {
      headers[k] = Array.isArray(v) ? [...v] : v;
    }
  }
  reply.hijack();
  reply.raw.writeHead(200, headers);
}

/** Registers operator handover, transfer, SSE, and employee public handover routes. */
export async function registerHandoverRoutes(
  app: FastifyInstance,
  deps: { prisma: PrismaClient; env: Env; eventBus: HandoverEventBus },
): Promise<void> {
  const { prisma, env, eventBus } = deps;
  const requireOperator = makeRequireOperator(prisma);

  app.post(
    "/handovers",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { assetId, kind, condition, damageNote } = openHandoverBodySchema.parse(request.body);
      const operator = request.operator!;
      const now = new Date();
      const expiresAt = new Date(now.getTime() + env.HANDOVER_TTL_MINUTES * 60_000);
      const token = generate128BitToken();
      const code = generateSixDigitCode();
      const codeHash = hashHandoverCode(code);

      try {
        const created = await prisma.$transaction(async (tx) => {
          const asset = await tx.asset.findUnique({
            where: { id: assetId },
            select: { id: true, status: true },
          });

          if (!asset) {
            throw new HandoverConflictError(404, "Asset not found");
          }
          if (kind === HandoverKind.ISSUE && asset.status !== AssetStatus.AVAILABLE) {
            throw new HandoverConflictError(
              409,
              "Only Available assets can open an Issue handover.",
            );
          }
          if (kind === HandoverKind.RETURN && asset.status !== AssetStatus.ISSUED) {
            throw new HandoverConflictError(409, "Only Issued assets can open a Return handover.");
          }

          await tx.handover.updateMany({
            where: {
              assetId,
              state: { in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.FILLED] },
            },
            data: { state: HandoverState.CLOSED },
          });

          const batch = await tx.handoverBatch.create({
            data: {
              token: generate128BitToken(),
              kind,
              codeHash,
              state: HandoverState.WAITING,
              expiresAt,
              items: {
                create: {
                  assetId,
                  condition: condition ? (condition as ReturnCondition) : null,
                  damageNote: damageNote ?? null,
                  state: HandoverState.WAITING,
                },
              },
            },
          });

          const handover = await tx.handover.create({
            data: {
              token,
              assetId,
              kind,
              codeHash,
              state: HandoverState.WAITING,
              attempts: 0,
              createdAt: now,
              expiresAt,
              batchId: batch.id,
            },
          });

          await tx.activityLog.create({
            data: {
              action: "Handover opened",
              assetId,
              assetRef: assetId,
              details: `${kind === HandoverKind.ISSUE ? "Issue" : "Return"} handover opened for ${env.HANDOVER_TTL_MINUTES} minutes`,
              actor: operator.name,
            },
          });

          return handover;
        });

        eventBus.emit({
          event: "handover.opened",
          token: created.token,
          assetId: created.assetId,
          kind: created.kind,
          state: created.state,
          expiresAt: created.expiresAt.toISOString(),
        });

        return reply.status(201).send({
          token: created.token,
          code,
          handover: {
            ...serializeOperatorHandover(created),
            code,
          },
        });
      } catch (err) {
        if (err instanceof HandoverConflictError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  app.get(
    "/handovers",
    {
      preHandler: [requireOperator],
    },
    async (request) => {
      const query = listHandoversQuerySchema.parse(request.query);
      await expireStaleHandovers(prisma, eventBus);

      const handovers = await prisma.handover.findMany({
        where: {
          ...(query.assetId ? { assetId: query.assetId } : {}),
          ...(query.open
            ? {
                state: {
                  in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.FILLED],
                },
                expiresAt: { gt: new Date() },
              }
            : {}),
        },
        include: {
          asset: {
            include: { holder: { select: HOLDER_SELECT } },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      });

      return {
        handovers: handovers.map((h) => serializeOperatorHandover(h)),
      };
    },
  );

  app.post(
    "/handovers/:id/approve",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = handoverParamSchema.parse(request.params);
      const operator = request.operator!;
      const now = new Date();

      try {
        const result = await prisma.$transaction(async (tx) => {
          const handover = await tx.handover.findFirst({
            where: { OR: [{ id }, { token: id }] },
            include: {
              asset: { include: { holder: { select: HOLDER_SELECT } } },
              batch: { include: { items: true } },
            },
          });

          if (!handover) {
            throw new HandoverConflictError(404, "Handover not found");
          }

          if (
            handover.expiresAt.getTime() <= now.getTime() &&
            (handover.state === HandoverState.WAITING ||
              handover.state === HandoverState.SCANNED ||
              handover.state === HandoverState.FILLED)
          ) {
            await tx.handover.updateMany({
              where: {
                id: handover.id,
                state: { in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.FILLED] },
              },
              data: { state: HandoverState.EXPIRED },
            });
            return { expired: true as const, handover };
          }

          if (handover.state === HandoverState.EXPIRED) {
            return { expired: true as const, handover };
          }

          const claimed = await tx.handover.updateMany({
            where: {
              id: handover.id,
              state: HandoverState.FILLED,
              expiresAt: { gt: now },
            },
            data: {
              state: HandoverState.APPROVED,
              approvedBy: operator.name,
            },
          });

          if (claimed.count === 0) {
            throw new HandoverConflictError(
              409,
              "Handover is not ready for approval or was already processed.",
            );
          }

          if (handover.batchId) {
            await tx.handoverBatch.update({
              where: { id: handover.batchId },
              data: { state: HandoverState.APPROVED, approvedBy: operator.name },
            });
            await tx.handoverItem.updateMany({
              where: { batchId: handover.batchId },
              data: { state: HandoverState.APPROVED },
            });
          }

          if (handover.kind === HandoverKind.RETURN) {
            const itemCondition = handover.batch?.items[0]?.condition ?? ReturnCondition.GOOD;
            const targetStatus =
              itemCondition === ReturnCondition.DAMAGED
                ? AssetStatus.DAMAGED
                : AssetStatus.AVAILABLE;

            const assetUpdated = await tx.asset.updateMany({
              where: { id: handover.assetId, status: AssetStatus.ISSUED },
              data: {
                status: targetStatus,
                ...(targetStatus === AssetStatus.AVAILABLE
                  ? { holderId: null, issuedAt: null, dueDate: null }
                  : {}),
              },
            });

            if (assetUpdated.count === 0) {
              throw new HandoverConflictError(409, "Asset is no longer Issued.");
            }

            await tx.assignment.updateMany({
              where: { assetId: handover.assetId, returnedAt: null },
              data: {
                returnedAt: now,
                ...(itemCondition === ReturnCondition.DAMAGED ? { damagedAt: now } : {}),
                condition: itemCondition,
                note: "Confirmed by the employee",
              },
            });

            const who = handover.asset.holder?.name ?? handover.submittedName ?? "employee";
            await tx.activityLog.create({
              data: {
                action: "Returned",
                assetId: handover.assetId,
                assetRef: handover.assetId,
                details: `Returned by ${who}. Confirmed by the employee`,
                actor: operator.name,
              },
            });

            const freshAsset = await tx.asset.findUniqueOrThrow({
              where: { id: handover.assetId },
              include: { holder: { select: HOLDER_SELECT } },
            });
            const freshHandover = await tx.handover.findUniqueOrThrow({
              where: { id: handover.id },
            });
            return {
              expired: false as const,
              handover: freshHandover,
              asset: freshAsset,
              assignment: null,
            };
          }

          if (
            !handover.submittedName ||
            !handover.submittedEmployeeId ||
            !handover.submittedDepartment ||
            !handover.submittedMobile
          ) {
            throw new HandoverConflictError(
              409,
              "Handover is missing employee submission details.",
            );
          }

          const employee = await upsertEmployeeFromSubmission(tx, {
            name: handover.submittedName,
            employeeId: handover.submittedEmployeeId,
            department: handover.submittedDepartment,
            designation: handover.submittedDesignation,
            mobile: handover.submittedMobile,
          });

          const dueDate = new Date(now.getTime() + env.DEFAULT_DUE_DAYS * DAY_MS);

          if (handover.kind === HandoverKind.TRANSFER) {
            const assetUpdated = await tx.asset.updateMany({
              where: { id: handover.assetId, status: AssetStatus.ISSUED },
              data: {
                status: AssetStatus.ISSUED,
                holderId: employee.id,
                department: employee.department,
                departmentId: employee.departmentId,
                issuedAt: now,
                dueDate,
              },
            });
            if (assetUpdated.count === 0) {
              throw new HandoverConflictError(409, "Asset is no longer Issued.");
            }

            await tx.assignment.updateMany({
              where: { assetId: handover.assetId, returnedAt: null },
              data: { returnedAt: now, condition: ReturnCondition.GOOD, note: "Transferred" },
            });
          } else {
            const assetUpdated = await tx.asset.updateMany({
              where: { id: handover.assetId, status: AssetStatus.AVAILABLE },
              data: {
                status: AssetStatus.ISSUED,
                holderId: employee.id,
                department: employee.department,
                departmentId: employee.departmentId,
                issuedAt: now,
                dueDate,
              },
            });
            if (assetUpdated.count === 0) {
              throw new HandoverConflictError(409, "Asset is no longer Available.");
            }
          }

          const assignment = await tx.assignment.create({
            data: {
              assetId: handover.assetId,
              employeeId: employee.id,
              issuedAt: now,
              dueDate,
            },
          });

          await tx.activityLog.create({
            data: {
              action: handover.kind === HandoverKind.TRANSFER ? "Transferred" : "Asset issued",
              assetId: handover.assetId,
              assetRef: handover.assetId,
              details: `${handover.kind === HandoverKind.TRANSFER ? "Transferred" : "Issued"} to ${employee.name}, ${employee.department} (${employee.employeeId}). Details entered by the employee.`,
              actor: operator.name,
            },
          });

          const freshAsset = await tx.asset.findUniqueOrThrow({
            where: { id: handover.assetId },
            include: { holder: { select: HOLDER_SELECT } },
          });
          const freshHandover = await tx.handover.findUniqueOrThrow({
            where: { id: handover.id },
          });

          return {
            expired: false as const,
            handover: freshHandover,
            asset: freshAsset,
            assignment,
          };
        });

        if (result.expired) {
          eventBus.emit({
            event: "handover.expired",
            token: result.handover.token,
            assetId: result.handover.assetId,
            kind: result.handover.kind,
            state: HandoverState.EXPIRED,
            expiresAt: result.handover.expiresAt.toISOString(),
          });
          return reply.status(410).send({ error: "Handover has expired." });
        }

        eventBus.emit({
          event: "handover.approved",
          token: result.handover.token,
          assetId: result.handover.assetId,
          kind: result.handover.kind,
          state: result.handover.state,
          expiresAt: result.handover.expiresAt.toISOString(),
        });

        return reply.status(200).send({
          ok: true,
          handover: serializeOperatorHandover(result.handover),
          asset: maskAssetResponse(result.asset),
          assignment: result.assignment,
        });
      } catch (err) {
        if (err instanceof HandoverConflictError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  app.post(
    "/handovers/:id/reject",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = handoverParamSchema.parse(request.params);
      const { reason } = rejectBodySchema.parse(request.body);
      const operator = request.operator!;

      try {
        const rejected = await prisma.$transaction(async (tx) => {
          const handover = await tx.handover.findFirst({
            where: { OR: [{ id }, { token: id }] },
          });
          if (!handover) {
            throw new HandoverConflictError(404, "Handover not found");
          }

          const updated = await tx.handover.updateMany({
            where: {
              id: handover.id,
              state: { in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.FILLED] },
            },
            data: {
              state: HandoverState.REJECTED,
              rejectReason: reason,
            },
          });

          if (updated.count === 0) {
            throw new HandoverConflictError(409, "Handover is no longer open.");
          }

          if (handover.batchId) {
            await tx.handoverBatch.update({
              where: { id: handover.batchId },
              data: { state: HandoverState.REJECTED, rejectReason: reason },
            });
            await tx.handoverItem.updateMany({
              where: { batchId: handover.batchId },
              data: { state: HandoverState.REJECTED },
            });
          }

          await tx.activityLog.create({
            data: {
              action: "Handover rejected",
              assetId: handover.assetId,
              assetRef: handover.assetId,
              details: `${handover.submittedName ?? "Employee"}: ${reason}`,
              actor: operator.name,
            },
          });

          return tx.handover.findUniqueOrThrow({ where: { id: handover.id } });
        });

        eventBus.emit({
          event: "handover.rejected",
          token: rejected.token,
          assetId: rejected.assetId,
          kind: rejected.kind,
          state: rejected.state,
          expiresAt: rejected.expiresAt.toISOString(),
        });

        return reply.status(200).send({
          ok: true,
          handover: serializeOperatorHandover(rejected),
        });
      } catch (err) {
        if (err instanceof HandoverConflictError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  app.post(
    "/handovers/:id/close",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = handoverParamSchema.parse(request.params);
      const handover = await prisma.handover.findFirst({
        where: { OR: [{ id }, { token: id }] },
      });

      if (!handover) {
        return reply.status(404).send({ error: "Handover not found" });
      }

      await prisma.handover.updateMany({
        where: {
          id: handover.id,
          state: { in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.FILLED] },
        },
        data: { state: HandoverState.CLOSED },
      });

      eventBus.emit({
        event: "handover.closed",
        token: handover.token,
        assetId: handover.assetId,
        kind: handover.kind,
        state: HandoverState.CLOSED,
        expiresAt: handover.expiresAt.toISOString(),
      });

      return reply.status(200).send({ ok: true });
    },
  );

  // Two-step transfer session endpoints
  app.post(
    "/transfers",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { assetId } = openTransferBodySchema.parse(request.body);
      const operator = request.operator!;
      const now = new Date();
      const expiresAt = new Date(now.getTime() + env.HANDOVER_TTL_MINUTES * 60_000);

      const releaseToken = generate128BitToken();
      const releaseCode = generateSixDigitCode();
      const receiveToken = generate128BitToken();
      const receiveCode = generateSixDigitCode();

      try {
        const created = await prisma.$transaction(async (tx) => {
          const asset = await tx.asset.findUnique({
            where: { id: assetId },
            select: { id: true, status: true, holderId: true },
          });

          if (!asset) {
            throw new HandoverConflictError(404, "Asset not found");
          }
          if (asset.status !== AssetStatus.ISSUED || !asset.holderId) {
            throw new HandoverConflictError(409, "Only Issued assets with a holder can transfer.");
          }

          const releaseHandover = await tx.handover.create({
            data: {
              token: releaseToken,
              assetId,
              kind: HandoverKind.TRANSFER,
              codeHash: hashHandoverCode(releaseCode),
              state: HandoverState.WAITING,
              createdAt: now,
              expiresAt,
            },
          });

          const receiveHandover = await tx.handover.create({
            data: {
              token: receiveToken,
              assetId,
              kind: HandoverKind.TRANSFER,
              codeHash: hashHandoverCode(receiveCode),
              state: HandoverState.WAITING,
              createdAt: now,
              expiresAt,
            },
          });

          const session = await tx.transferSession.create({
            data: {
              assetId,
              fromEmployeeId: asset.holderId,
              releaseHandoverId: releaseHandover.id,
              receiveHandoverId: receiveHandover.id,
              state: TransferState.RELEASE_PENDING,
            },
          });

          await tx.activityLog.create({
            data: {
              action: "Transfer opened",
              assetId,
              assetRef: assetId,
              details: "Two-step transfer opened (release + receive)",
              actor: operator.name,
            },
          });

          return { session, releaseHandover, receiveHandover };
        });

        eventBus.emit({
          event: "transfer.opened",
          token: created.releaseHandover.token,
          assetId,
          kind: HandoverKind.TRANSFER,
          state: created.session.state,
          expiresAt: expiresAt.toISOString(),
        });

        return reply.status(201).send({
          transferSession: created.session,
          release: {
            id: created.releaseHandover.id,
            token: created.releaseHandover.token,
            code: releaseCode,
            expiresAt: expiresAt.toISOString(),
          },
          receive: {
            id: created.receiveHandover.id,
            token: created.receiveHandover.token,
            code: receiveCode,
            expiresAt: expiresAt.toISOString(),
          },
        });
      } catch (err) {
        if (err instanceof HandoverConflictError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  app.post(
    "/transfers/:id/approve",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = transferParamSchema.parse(request.params);
      const operator = request.operator!;
      const now = new Date();

      try {
        const result = await prisma.$transaction(async (tx) => {
          const session = await tx.transferSession.findUnique({
            where: { id },
            include: {
              releaseHandover: true,
              receiveHandover: true,
              fromEmployee: { select: { name: true, employeeId: true } },
            },
          });

          if (!session) {
            throw new HandoverConflictError(404, "Transfer session not found");
          }

          if (
            session.releaseHandover.expiresAt.getTime() <= now.getTime() ||
            session.receiveHandover.expiresAt.getTime() <= now.getTime()
          ) {
            throw new HandoverConflictError(410, "Transfer handover has expired.");
          }

          if (
            session.releaseHandover.state !== HandoverState.FILLED ||
            session.receiveHandover.state !== HandoverState.FILLED
          ) {
            throw new HandoverConflictError(
              409,
              "Both current holder release and new employee receipt must be completed before approval.",
            );
          }

          const claimed = await tx.transferSession.updateMany({
            where: {
              id: session.id,
              state: {
                in: [
                  TransferState.RELEASE_PENDING,
                  TransferState.RECEIVE_PENDING,
                  TransferState.READY_FOR_APPROVAL,
                ],
              },
            },
            data: {
              state: TransferState.APPROVED,
              approvedBy: operator.name,
              approvedAt: now,
            },
          });

          if (claimed.count === 0) {
            throw new HandoverConflictError(409, "Transfer session was already processed.");
          }

          const recv = session.receiveHandover;
          if (
            !recv.submittedName ||
            !recv.submittedEmployeeId ||
            !recv.submittedDepartment ||
            !recv.submittedMobile
          ) {
            throw new HandoverConflictError(409, "New employee details are incomplete.");
          }

          await tx.handover.updateMany({
            where: { id: { in: [session.releaseHandoverId, session.receiveHandoverId] } },
            data: { state: HandoverState.APPROVED, approvedBy: operator.name },
          });

          const newEmployee = await upsertEmployeeFromSubmission(tx, {
            name: recv.submittedName,
            employeeId: recv.submittedEmployeeId,
            department: recv.submittedDepartment,
            designation: recv.submittedDesignation,
            mobile: recv.submittedMobile,
          });

          const dueDate = new Date(now.getTime() + env.DEFAULT_DUE_DAYS * DAY_MS);

          const assetUpdated = await tx.asset.updateMany({
            where: { id: session.assetId, status: AssetStatus.ISSUED },
            data: {
              holderId: newEmployee.id,
              department: newEmployee.department,
              departmentId: newEmployee.departmentId,
              issuedAt: now,
              dueDate,
            },
          });
          if (assetUpdated.count === 0) {
            throw new HandoverConflictError(409, "Asset is no longer Issued.");
          }

          // Close previous holder's open assignment while preserving the historical row
          await tx.assignment.updateMany({
            where: { assetId: session.assetId, returnedAt: null },
            data: {
              returnedAt: now,
              condition: ReturnCondition.GOOD,
              note: `Transferred to ${newEmployee.employeeId}`,
            },
          });

          const newAssignment = await tx.assignment.create({
            data: {
              assetId: session.assetId,
              employeeId: newEmployee.id,
              issuedAt: now,
              dueDate,
            },
          });

          await tx.activityLog.create({
            data: {
              action: "Transferred",
              assetId: session.assetId,
              assetRef: session.assetId,
              details: `Transferred from ${session.fromEmployee.name} to ${newEmployee.name} (${newEmployee.employeeId}).`,
              actor: operator.name,
            },
          });

          const asset = await tx.asset.findUniqueOrThrow({
            where: { id: session.assetId },
            include: { holder: { select: HOLDER_SELECT } },
          });

          return { sessionId: session.id, asset, newAssignment };
        });

        eventBus.emit({
          event: "transfer.approved",
          assetId: result.asset.id,
          kind: HandoverKind.TRANSFER,
          state: TransferState.APPROVED,
        });

        return reply.status(200).send({
          ok: true,
          asset: maskAssetResponse(result.asset),
          assignment: result.newAssignment,
        });
      } catch (err) {
        if (err instanceof HandoverConflictError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    },
  );

  app.get(
    "/transfers/:id",
    {
      preHandler: [requireOperator],
    },
    async (request, reply) => {
      const { id } = transferParamSchema.parse(request.params);
      const session = await prisma.transferSession.findUnique({
        where: { id },
        include: {
          releaseHandover: true,
          receiveHandover: true,
          fromEmployee: { select: { id: true, name: true, employeeId: true, department: true } },
          asset: { select: { id: true, type: true, status: true, number: true, imei: true } },
        },
      });
      if (!session) {
        return reply.status(404).send({ error: "Transfer session not found" });
      }
      return {
        transferSession: {
          id: session.id,
          assetId: session.assetId,
          state: session.state,
          fromEmployee: session.fromEmployee,
        },
        release: serializeOperatorHandover(session.releaseHandover),
        receive: serializeOperatorHandover(session.receiveHandover),
      };
    },
  );

  // Public employee endpoints (cookie session + URL token fallback)
  app.get("/public/handovers/status", async (request, reply) => {
    const q = request.query as { a?: string };
    const assetId = typeof q.a === "string" ? q.a.trim() : "";
    if (!assetId) {
      return reply.status(400).send({ error: "assetId query param a is required" });
    }
    const latest = await prisma.handover.findFirst({
      where: { assetId },
      orderBy: { createdAt: "desc" },
      select: { kind: true, state: true, expiresAt: true },
    });
    if (!latest) {
      return { status: "no-handover" };
    }
    let state = latest.state;
    if (
      latest.expiresAt.getTime() <= Date.now() &&
      (state === HandoverState.WAITING ||
        state === HandoverState.SCANNED ||
        state === HandoverState.FILLED)
    ) {
      state = HandoverState.EXPIRED;
    }
    if (state === HandoverState.APPROVED) return { status: "used", kind: latest.kind };
    if (state === HandoverState.EXPIRED) return { status: "expired", kind: latest.kind };
    if (state === HandoverState.LOCKED) return { status: "locked", kind: latest.kind };
    if (state === HandoverState.CLOSED || state === HandoverState.REJECTED) {
      return { status: "no-handover", kind: latest.kind };
    }
    return { status: "verify", kind: latest.kind };
  });

  const getPublicHandoverByToken = async (token: string, reply: FastifyReply) => {
    const handover = await prisma.handover.findUnique({
      where: { token },
      include: {
        asset: {
          include: { holder: { select: HOLDER_SELECT } },
        },
        releaseForTransfer: { select: { id: true } },
        receiveForTransfer: { select: { id: true } },
      },
    });

    if (!handover) {
      return reply.status(404).send({ error: "Handover not found" });
    }

    let state = handover.state;
    if (
      handover.expiresAt.getTime() <= Date.now() &&
      (state === HandoverState.WAITING ||
        state === HandoverState.SCANNED ||
        state === HandoverState.FILLED)
    ) {
      await prisma.handover.updateMany({
        where: {
          id: handover.id,
          state: { in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.FILLED] },
        },
        data: { state: HandoverState.EXPIRED },
      });
      state = HandoverState.EXPIRED;
      eventBus.emit({
        event: "handover.expired",
        token: handover.token,
        assetId: handover.assetId,
        kind: handover.kind,
        state: HandoverState.EXPIRED,
        expiresAt: handover.expiresAt.toISOString(),
      });
    }

    const defaultDueDate = new Date(Date.now() + env.DEFAULT_DUE_DAYS * DAY_MS).toISOString();
    const transferRole = handover.releaseForTransfer
      ? "release"
      : handover.receiveForTransfer
        ? "receive"
        : undefined;

    return reply.status(200).send({
      token: handover.token,
      assetId: handover.assetId,
      kind: handover.kind,
      ...(transferRole ? { transferRole } : {}),
      state,
      createdAt: handover.createdAt.toISOString(),
      expiresAt: handover.expiresAt.toISOString(),
      submittedAt: handover.submittedAt ? handover.submittedAt.toISOString() : null,
      rejectReason: handover.rejectReason,
      defaultDueDate,
      asset: maskAssetResponse(handover.asset),
    });
  };

  app.get("/public/handovers/session", async (request, reply) => {
    const token = readHandoverTokenFromCookie(request, env);
    if (!token) {
      return reply.status(401).send({ error: "Handover session missing or expired" });
    }
    return getPublicHandoverByToken(token, reply);
  });

  app.get("/public/handovers/:token", async (request, reply) => {
    const { token } = tokenParamSchema.parse(request.params);
    return getPublicHandoverByToken(token, reply);
  });

  const submitPublicHandoverByToken = async (token: string, body: unknown, reply: FastifyReply) => {
    const now = new Date();

    const handover = await prisma.handover.findUnique({
      where: { token },
      include: {
        releaseForTransfer: {
          include: { fromEmployee: true },
        },
        receiveForTransfer: true,
      },
    });

    if (!handover) {
      return reply.status(404).send({ error: "Handover not found" });
    }

    if (handover.state === HandoverState.LOCKED) {
      return reply.status(423).send({ error: "Handover is locked." });
    }

    if (
      handover.expiresAt.getTime() <= now.getTime() &&
      (handover.state === HandoverState.WAITING ||
        handover.state === HandoverState.SCANNED ||
        handover.state === HandoverState.FILLED)
    ) {
      await prisma.handover.updateMany({
        where: {
          id: handover.id,
          state: { in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.FILLED] },
        },
        data: { state: HandoverState.EXPIRED },
      });
      eventBus.emit({
        event: "handover.expired",
        token: handover.token,
        assetId: handover.assetId,
        kind: handover.kind,
        state: HandoverState.EXPIRED,
        expiresAt: handover.expiresAt.toISOString(),
      });
      return reply.status(410).send({ error: "Handover has expired." });
    }

    if (handover.state === HandoverState.EXPIRED) {
      return reply.status(410).send({ error: "Handover has expired." });
    }

    const isRelease = Boolean(handover.releaseForTransfer);
    const releaseParsed = isRelease ? submitReleaseBodySchema.safeParse(body) : null;
    const empParsed =
      releaseParsed && releaseParsed.success ? null : submitEmployeeBodySchema.parse(body);

    const submissionFields =
      releaseParsed?.success && handover.releaseForTransfer
        ? {
            submittedName: handover.releaseForTransfer.fromEmployee.name,
            submittedEmployeeId: handover.releaseForTransfer.fromEmployee.employeeId,
            submittedDepartment: handover.releaseForTransfer.fromEmployee.department,
            submittedDesignation: handover.releaseForTransfer.fromEmployee.designation,
            submittedMobile: handover.releaseForTransfer.fromEmployee.mobile,
          }
        : {
            submittedName: empParsed!.name,
            submittedEmployeeId: empParsed!.employeeId,
            submittedDepartment: empParsed!.department,
            submittedDesignation: empParsed!.designation ?? null,
            submittedMobile: empParsed!.mobile,
          };

    const updated = await prisma.$transaction(async (tx) => {
      const claimed = await tx.handover.updateMany({
        where: {
          id: handover.id,
          state: { in: [HandoverState.WAITING, HandoverState.SCANNED] },
          expiresAt: { gt: now },
        },
        data: {
          state: HandoverState.FILLED,
          submittedAt: now,
          ...submissionFields,
        },
      });

      if (claimed.count === 0) {
        return { ok: false as const };
      }

      if (handover.batchId) {
        await tx.handoverBatch.update({
          where: { id: handover.batchId },
          data: {
            state: HandoverState.FILLED,
            submittedAt: now,
            ...submissionFields,
          },
        });
        await tx.handoverItem.updateMany({
          where: { batchId: handover.batchId },
          data: { state: HandoverState.FILLED },
        });
      }

      if (handover.releaseForTransfer) {
        await tx.transferSession.update({
          where: { id: handover.releaseForTransfer.id },
          data: { state: TransferState.RECEIVE_PENDING },
        });
      }
      if (handover.receiveForTransfer) {
        await tx.transferSession.update({
          where: { id: handover.receiveForTransfer.id },
          data: { state: TransferState.READY_FOR_APPROVAL },
        });
      }

      return { ok: true as const };
    });

    if (!updated.ok) {
      return reply
        .status(409)
        .send({ error: "Handover was already submitted or is no longer open." });
    }

    eventBus.emit({
      event: "handover.submitted",
      token: handover.token,
      assetId: handover.assetId,
      kind: handover.kind,
      state: HandoverState.FILLED,
      expiresAt: handover.expiresAt.toISOString(),
    });

    return reply.status(200).send({
      ok: true,
      state: HandoverState.FILLED,
      submittedAt: now.toISOString(),
    });
  };

  app.post(
    "/public/handovers/session/submit",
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
      return submitPublicHandoverByToken(token, request.body, reply);
    },
  );

  app.post(
    "/public/handovers/:token/submit",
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
      return submitPublicHandoverByToken(token, request.body, reply);
    },
  );

  // Server-Sent Events: Operator stream
  app.get(
    "/events",
    {
      preHandler: [requireOperator],
    },
    async (request, reply) => {
      writeSseHeaders(reply);
      reply.raw.write(formatSseFrame("connected", { status: "ok", ts: new Date().toISOString() }));

      const unsubscribe = eventBus.onOperator((payload) => {
        if (!reply.raw.destroyed) {
          reply.raw.write(formatSseFrame(payload.event, payload));
        }
      });

      const heartbeat = setInterval(() => {
        if (!reply.raw.destroyed) {
          reply.raw.write(": ping\n\n");
        }
      }, 25_000);

      request.raw.on("close", () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
    },
  );

  // Server-Sent Events: Public employee handover (or batch return) stream
  const openTokenSseStream = async (
    token: string,
    request: { raw: { on: (event: string, cb: () => void) => void } },
    reply: FastifyReply,
  ) => {
    const handover = await prisma.handover.findUnique({
      where: { token },
      select: {
        token: true,
        assetId: true,
        kind: true,
        state: true,
        expiresAt: true,
      },
    });

    const batch = !handover
      ? await prisma.handoverBatch.findUnique({
          where: { token },
          include: { items: { select: { assetId: true }, take: 1 } },
        })
      : null;

    if (!handover && !batch) {
      return reply.status(404).send({ error: "Handover not found" });
    }

    const initialPayload = handover
      ? {
          event: "state",
          token: handover.token,
          assetId: handover.assetId,
          kind: handover.kind,
          state: handover.state,
          expiresAt: handover.expiresAt.toISOString(),
          ts: new Date().toISOString(),
        }
      : {
          event: "state",
          token: batch!.token,
          assetId: batch!.items[0]?.assetId ?? "",
          kind: batch!.kind,
          state: batch!.state,
          expiresAt: batch!.expiresAt.toISOString(),
          ts: new Date().toISOString(),
        };

    writeSseHeaders(reply);
    reply.raw.write(formatSseFrame("state", initialPayload));

    const unsubscribe = eventBus.onToken(token, (payload) => {
      if (!reply.raw.destroyed) {
        reply.raw.write(formatSseFrame(payload.event, payload));
      }
    });

    const heartbeat = setInterval(() => {
      if (!reply.raw.destroyed) {
        reply.raw.write(": ping\n\n");
      }
    }, 25_000);

    request.raw.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  };

  app.get("/public/handovers/session/events", async (request, reply) => {
    const token = readHandoverTokenFromCookie(request, env);
    if (!token) {
      return reply.status(401).send({ error: "Handover session missing or expired" });
    }
    return openTokenSseStream(token, request, reply);
  });

  app.get("/public/handovers/:token/events", async (request, reply) => {
    const { token } = tokenParamSchema.parse(request.params);
    return openTokenSseStream(token, request, reply);
  });
}
