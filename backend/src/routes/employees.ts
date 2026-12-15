import { AssetStatus, type PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  computeDaysHeld,
  computeLadderStatus,
  getLadderSettings,
  isIssuedButQuiet,
} from "../lib/ladder.js";
import { maskAssetResponse, maskNumber } from "../lib/masking.js";
import { makeRequireOperator } from "../lib/session-guard.js";

const searchEmployeesQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
});

const employeeParamsSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

async function findEmployeeByIdOrCode(prisma: PrismaClient, idOrCode: string) {
  return prisma.employee.findFirst({
    where: {
      OR: [{ id: idOrCode }, { employeeId: { equals: idOrCode, mode: "insensitive" } }],
    },
    include: {
      heldAssets: {
        where: { status: AssetStatus.ISSUED },
        include: {
          billLines: {
            select: { billedAmount: true, reason: true },
            orderBy: { id: "desc" },
            take: 10,
          },
        },
        orderBy: { issuedAt: "asc" },
      },
    },
  });
}

/** Registers employee inventory, ladder status, and no-dues clearance endpoints. */
export async function registerEmployeeRoutes(
  app: FastifyInstance,
  deps: { prisma: PrismaClient },
): Promise<void> {
  const { prisma } = deps;
  const requireOperator = makeRequireOperator(prisma);

  app.get(
    "/employees",
    {
      preHandler: [requireOperator],
    },
    async (request) => {
      const { search } = searchEmployeesQuerySchema.parse(request.query);
      const q = search?.trim();
      const now = new Date();
      const settings = await getLadderSettings(prisma);

      const employees = await prisma.employee.findMany({
        where: q
          ? {
              OR: [
                { name: { contains: q, mode: "insensitive" } },
                { employeeId: { contains: q, mode: "insensitive" } },
                { department: { contains: q, mode: "insensitive" } },
                { designation: { contains: q, mode: "insensitive" } },
              ],
            }
          : {},
        include: {
          heldAssets: {
            where: { status: AssetStatus.ISSUED },
            select: { id: true, dueDate: true },
          },
        },
        orderBy: { name: "asc" },
      });

      return {
        employees: employees.map((emp) => {
          const overdueCount = emp.heldAssets.filter((a) => {
            const st = computeLadderStatus(a.dueDate, now, settings);
            return st === "Overdue" || st === "Not responding" || st === "Unreturned";
          }).length;

          return {
            id: emp.id,
            name: emp.name,
            employeeId: emp.employeeId,
            department: emp.department,
            designation: emp.designation,
            mobile: maskNumber(emp.mobile) ?? "",
            optedOut: emp.optedOut,
            heldCount: emp.heldAssets.length,
            overdueCount,
          };
        }),
      };
    },
  );

  app.get(
    "/employees/:id",
    {
      preHandler: [requireOperator],
    },
    async (request, reply) => {
      const { id } = employeeParamsSchema.parse(request.params);
      const emp = await findEmployeeByIdOrCode(prisma, id);
      if (!emp) {
        return reply.status(404).send({ error: "Employee not found" });
      }

      const now = new Date();
      const settings = await getLadderSettings(prisma);

      const holdings = emp.heldAssets.map((asset) => {
        const ladderStatus = computeLadderStatus(asset.dueDate, now, settings);
        return {
          ...maskAssetResponse(asset),
          daysHeld: computeDaysHeld(asset.issuedAt, asset.registeredAt, now),
          ladderStatus,
          quiet: isIssuedButQuiet(asset.billLines),
        };
      });

      const overdueCount = holdings.filter(
        (h) =>
          h.ladderStatus === "Overdue" ||
          h.ladderStatus === "Not responding" ||
          h.ladderStatus === "Unreturned",
      ).length;

      return {
        employee: {
          id: emp.id,
          name: emp.name,
          employeeId: emp.employeeId,
          department: emp.department,
          designation: emp.designation,
          mobile: maskNumber(emp.mobile) ?? "",
          optedOut: emp.optedOut,
        },
        holdings,
        heldCount: holdings.length,
        overdueCount,
        noDuesStatus: holdings.length > 0 ? ("WAITING" as const) : ("RELEASED" as const),
      };
    },
  );

  app.get(
    "/employees/:id/no-dues",
    {
      preHandler: [requireOperator],
    },
    async (request, reply) => {
      const { id } = employeeParamsSchema.parse(request.params);
      const emp = await findEmployeeByIdOrCode(prisma, id);
      if (!emp) {
        return reply.status(404).send({ error: "Employee not found" });
      }

      const now = new Date();
      const settings = await getLadderSettings(prisma);

      const holdings = emp.heldAssets.map((asset) => ({
        ...maskAssetResponse(asset),
        daysHeld: computeDaysHeld(asset.issuedAt, asset.registeredAt, now),
        ladderStatus: computeLadderStatus(asset.dueDate, now, settings),
        quiet: isIssuedButQuiet(asset.billLines),
      }));

      const status = holdings.length > 0 ? ("WAITING" as const) : ("RELEASED" as const);

      return {
        employee: {
          id: emp.id,
          name: emp.name,
          employeeId: emp.employeeId,
          department: emp.department,
          designation: emp.designation,
          mobile: maskNumber(emp.mobile) ?? "",
        },
        status,
        heldCount: holdings.length,
        holdings,
      };
    },
  );
}
