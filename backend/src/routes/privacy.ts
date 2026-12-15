import { AssetStatus, HandoverState, TransferState, type PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { maskNumber } from "../lib/masking.js";
import { makeRequireOperator, requireCsrf } from "../lib/session-guard.js";

export const PRIVACY_RETENTION_KEY = "privacy_retention";

export const retentionPolicySchema = z.object({
  auditLogDays: z.coerce.number().int().min(365).max(3650).default(2555),
  scanEventDays: z.coerce.number().int().min(30).max(1825).default(365),
  notificationDays: z.coerce.number().int().min(30).max(1825).default(180),
  formerEmployeeGraceDays: z.coerce.number().int().min(0).max(3650).default(90),
  billFileDays: z.coerce.number().int().min(180).max(3650).default(1095),
});

export type RetentionPolicy = z.infer<typeof retentionPolicySchema>;

export const DEFAULT_RETENTION_POLICY: RetentionPolicy = {
  auditLogDays: 2555,
  scanEventDays: 365,
  notificationDays: 180,
  formerEmployeeGraceDays: 90,
  billFileDays: 1095,
};

export const privacyEmployeeParamSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

export const privacyDeleteBodySchema = z.object({
  confirm: z.literal(true, {
    errorMap: () => ({ message: "Explicit confirmation (confirm: true) is required." }),
  }),
  reason: z.string().trim().min(3, "A brief reason is required").max(300),
});

class PrivacyConflictError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

async function getRetentionPolicy(prisma: PrismaClient): Promise<RetentionPolicy> {
  const row = await prisma.setting.findUnique({ where: { key: PRIVACY_RETENTION_KEY } });
  const parsed = retentionPolicySchema.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULT_RETENTION_POLICY;
}

async function findEmployee(prisma: PrismaClient, idOrCode: string) {
  return prisma.employee.findFirst({
    where: {
      OR: [{ id: idOrCode }, { employeeId: { equals: idOrCode, mode: "insensitive" } }],
    },
  });
}

/** Registers India DPDP Act 2023 retention settings, employee data export, and erasure routes. */
export async function registerPrivacyRoutes(
  app: FastifyInstance,
  deps: { prisma: PrismaClient },
): Promise<void> {
  const { prisma } = deps;
  const requireOperator = makeRequireOperator(prisma);

  app.get(
    "/privacy/retention",
    {
      preHandler: [requireOperator],
    },
    async () => {
      const policy = await getRetentionPolicy(prisma);
      return {
        regulation: "India Digital Personal Data Protection Act, 2023",
        policy,
      };
    },
  );

  app.put(
    "/privacy/retention",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request) => {
      const policy = retentionPolicySchema.parse(request.body);
      const operator = request.operator!;

      await prisma.$transaction(async (tx) => {
        await tx.setting.upsert({
          where: { key: PRIVACY_RETENTION_KEY },
          create: { key: PRIVACY_RETENTION_KEY, value: policy },
          update: { value: policy },
        });
        await tx.activityLog.create({
          data: {
            action: "Retention policy updated",
            assetRef: "—",
            details: `DPDP retention updated: scan=${policy.scanEventDays}d, notifications=${policy.notificationDays}d, formerEmployeeGrace=${policy.formerEmployeeGraceDays}d`,
            actor: operator.name,
          },
        });
      });

      return {
        ok: true,
        policy,
      };
    },
  );

  app.get(
    "/employees/:id/privacy/export",
    {
      preHandler: [requireOperator],
    },
    async (request, reply) => {
      const { id } = privacyEmployeeParamSchema.parse(request.params);
      const operator = request.operator!;
      const employee = await findEmployee(prisma, id);

      if (!employee) {
        return reply.status(404).send({ error: "Employee not found" });
      }

      const [assignments, reminders, notifications] = await Promise.all([
        prisma.assignment.findMany({
          where: { employeeId: employee.id },
          include: {
            asset: {
              select: { id: true, type: true, status: true, operator: true, device: true },
            },
          },
          orderBy: { issuedAt: "desc" },
        }),
        prisma.reminder.findMany({
          where: { employeeId: employee.id },
          orderBy: { createdAt: "desc" },
        }),
        prisma.notification.findMany({
          where: { employeeId: employee.id },
          select: {
            id: true,
            channel: true,
            template: true,
            status: true,
            sentAt: true,
            createdAt: true,
          },
          orderBy: { createdAt: "desc" },
        }),
      ]);

      await prisma.activityLog.create({
        data: {
          action: "Employee data exported",
          assetRef: "—",
          details: `DPDP Data Principal export generated for employee record ${employee.id}`,
          actor: operator.name,
        },
      });

      return {
        exportedAt: new Date().toISOString(),
        regulation: "India DPDP Act 2023 (Section 11)",
        principal: {
          id: employee.id,
          employeeId: employee.employeeId,
          name: employee.name,
          department: employee.department,
          designation: employee.designation,
          mobileMasked: maskNumber(employee.mobile),
          optedOut: employee.optedOut,
          createdAt: employee.createdAt.toISOString(),
        },
        assignments: assignments.map((a) => ({
          id: a.id,
          assetId: a.assetId,
          assetType: a.asset.type,
          assetStatus: a.asset.status,
          issuedAt: a.issuedAt.toISOString(),
          dueDate: a.dueDate ? a.dueDate.toISOString() : null,
          returnedAt: a.returnedAt ? a.returnedAt.toISOString() : null,
          condition: a.condition,
        })),
        reminders: reminders.map((r) => ({
          id: r.id,
          assetId: r.assetId,
          stage: r.stage,
          dueDate: r.dueDate.toISOString(),
          sentAt: r.sentAt ? r.sentAt.toISOString() : null,
          extensionStatus: r.extensionStatus,
        })),
        notifications: notifications.map((n) => ({
          id: n.id,
          channel: n.channel,
          template: n.template,
          status: n.status,
          sentAt: n.sentAt ? n.sentAt.toISOString() : null,
          createdAt: n.createdAt.toISOString(),
        })),
        auditNotice:
          "Institutional Asset & ActivityLog audit records retain non-sensitive asset IDs for compliance per Section 17.",
      };
    },
  );

  app.post(
    "/employees/:id/privacy/delete",
    {
      preHandler: [requireOperator, requireCsrf],
    },
    async (request, reply) => {
      const { id } = privacyEmployeeParamSchema.parse(request.params);
      const { reason } = privacyDeleteBodySchema.parse(request.body);
      const operator = request.operator!;
      const now = new Date();

      try {
        const result = await prisma.$transaction(async (tx) => {
          const employee = await tx.employee.findFirst({
            where: {
              OR: [{ id }, { employeeId: { equals: id, mode: "insensitive" } }],
            },
          });

          if (!employee) {
            throw new PrivacyConflictError(404, "Employee not found");
          }

          const heldCount = await tx.asset.count({
            where: {
              holderId: employee.id,
              status: AssetStatus.ISSUED,
            },
          });
          if (heldCount > 0) {
            throw new PrivacyConflictError(
              409,
              "Cannot erase employee data while Issued institutional assets remain held.",
            );
          }

          const openTransfers = await tx.transferSession.count({
            where: {
              fromEmployeeId: employee.id,
              state: {
                in: [
                  TransferState.RELEASE_PENDING,
                  TransferState.RECEIVE_PENDING,
                  TransferState.READY_FOR_APPROVAL,
                ],
              },
            },
          });
          if (openTransfers > 0) {
            throw new PrivacyConflictError(
              409,
              "Cannot erase employee data while a transfer session is still open.",
            );
          }

          const openHandovers = await tx.handover.count({
            where: {
              submittedEmployeeId: employee.employeeId,
              state: { in: [HandoverState.WAITING, HandoverState.SCANNED, HandoverState.FILLED] },
            },
          });
          if (openHandovers > 0) {
            throw new PrivacyConflictError(
              409,
              "Cannot erase employee data while a handover awaits completion or approval.",
            );
          }

          const priorEmployeeCode = employee.employeeId;
          const anonymizedCode = `ERASED-${employee.id.slice(-8).toUpperCase()}`;

          await tx.capabilityToken.updateMany({
            where: { employeeId: employee.id, revokedAt: null },
            data: { revokedAt: now },
          });

          await tx.employee.update({
            where: { id: employee.id },
            data: {
              name: "Erased Employee",
              employeeId: anonymizedCode,
              designation: null,
              mobile: "0000000000",
              optedOut: true,
            },
          });

          await tx.handover.updateMany({
            where: { submittedEmployeeId: priorEmployeeCode },
            data: {
              submittedName: "Erased Employee",
              submittedEmployeeId: anonymizedCode,
              submittedDesignation: null,
              submittedMobile: null,
            },
          });

          await tx.handoverBatch.updateMany({
            where: { submittedEmployeeId: priorEmployeeCode },
            data: {
              submittedName: "Erased Employee",
              submittedEmployeeId: anonymizedCode,
              submittedDesignation: null,
              submittedMobile: null,
            },
          });

          await tx.notification.updateMany({
            where: { employeeId: employee.id },
            data: {
              payload: { redacted: true, reason: "DPDP_ERASURE" },
            },
          });

          await tx.activityLog.create({
            data: {
              action: "Employee personal data erased",
              assetRef: "—",
              details: `DPDP erasure completed for record ${employee.id} (${anonymizedCode}). Reason: ${reason}`,
              actor: operator.name,
            },
          });

          return { employeeId: employee.id, anonymizedCode };
        });

        return reply.status(200).send({
          ok: true,
          erased: true,
          recordId: result.employeeId,
          anonymizedEmployeeId: result.anonymizedCode,
          erasedAt: now.toISOString(),
        });
      } catch (err) {
        if (err instanceof PrivacyConflictError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }
    },
  );
}
