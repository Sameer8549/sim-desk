import { AssetStatus, BillLineCategory, HandoverState, type PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { computeLadderStatus, DAY_MS, getLadderSettings } from "../lib/ladder.js";
import { maskAssetResponse, maskNumber } from "../lib/masking.js";
import { makeRequireOperator } from "../lib/session-guard.js";

/** Registers the Home To-Do aggregation endpoint. */
export async function registerTodoRoutes(
  app: FastifyInstance,
  deps: { prisma: PrismaClient },
): Promise<void> {
  const { prisma } = deps;
  const requireOperator = makeRequireOperator(prisma);

  app.get(
    "/todo",
    {
      preHandler: [requireOperator],
    },
    async () => {
      const now = new Date();
      const settings = await getLadderSettings(prisma);

      const [
        waitingHandovers,
        waitingBatches,
        overdueAssets,
        badAssets,
        billMismatches,
        draftCount,
      ] = await Promise.all([
        prisma.handover.findMany({
          where: { state: HandoverState.FILLED, expiresAt: { gt: now } },
          include: { asset: true },
          orderBy: { submittedAt: "desc" },
        }),
        prisma.handoverBatch.findMany({
          where: {
            state: HandoverState.FILLED,
            expiresAt: { gt: now },
            handovers: { none: {} },
          },
          include: { items: true },
          orderBy: { submittedAt: "desc" },
        }),
        prisma.asset.findMany({
          where: {
            status: AssetStatus.ISSUED,
            dueDate: { lt: now },
            holderId: { not: null },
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
          orderBy: { dueDate: "asc" },
        }),
        prisma.asset.findMany({
          where: { status: { in: [AssetStatus.LOST, AssetStatus.DAMAGED] } },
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
          orderBy: { updatedAt: "desc" },
        }),
        prisma.billLine.findMany({
          where: {
            category: { in: [BillLineCategory.EXCEPTION, BillLineCategory.UNMATCHED] },
            verified: false,
          },
          include: {
            bill: { select: { id: true, month: true, fileName: true } },
          },
          orderBy: { lineNumber: "asc" },
          take: 50,
        }),
        prisma.suspensionDraft.count(),
      ]);

      const approvalsWaiting = [
        ...waitingHandovers.map((h) => ({
          id: h.id,
          token: h.token,
          kind: h.kind,
          assetIds: [h.assetId],
          employeeName: h.submittedName ?? "Employee",
          submittedAt: h.submittedAt?.toISOString() ?? null,
          expiresAt: h.expiresAt.toISOString(),
        })),
        ...waitingBatches.map((b) => ({
          id: b.id,
          token: b.token,
          kind: b.kind,
          assetIds: b.items.map((i) => i.assetId),
          employeeName: b.submittedName ?? "Employee",
          submittedAt: b.submittedAt?.toISOString() ?? null,
          expiresAt: b.expiresAt.toISOString(),
        })),
      ];

      const groupedOverdue = new Map<
        string,
        {
          employeeId: string;
          employeeCode: string;
          name: string;
          department: string;
          mobile: string;
          assetIds: string[];
          maxDaysPastDue: number;
          highestLadderStatus: string;
        }
      >();

      const unreturnedAssets: ReturnType<typeof maskAssetResponse>[] = [];

      for (const asset of overdueAssets) {
        if (!asset.holder) continue;
        const ladderStatus = computeLadderStatus(asset.dueDate, now, settings);
        const daysPastDue = asset.dueDate
          ? Math.max(1, Math.floor((now.getTime() - asset.dueDate.getTime()) / DAY_MS))
          : 0;

        if (ladderStatus === "Unreturned") {
          unreturnedAssets.push(maskAssetResponse(asset));
        }

        const existing = groupedOverdue.get(asset.holder.id);
        if (!existing) {
          groupedOverdue.set(asset.holder.id, {
            employeeId: asset.holder.id,
            employeeCode: asset.holder.employeeId,
            name: asset.holder.name,
            department: asset.holder.department,
            mobile: maskNumber(asset.holder.mobile) ?? "",
            assetIds: [asset.id],
            maxDaysPastDue: daysPastDue,
            highestLadderStatus: ladderStatus,
          });
        } else {
          existing.assetIds.push(asset.id);
          if (daysPastDue > existing.maxDaysPastDue) {
            existing.maxDaysPastDue = daysPastDue;
            existing.highestLadderStatus = ladderStatus;
          }
        }
      }

      const overdueByEmployee = Array.from(groupedOverdue.values());

      return {
        approvalsWaiting,
        overdueByEmployee,
        needsDecision: {
          lostOrDamaged: badAssets.map(maskAssetResponse),
          unreturnedForSuspensionReview: unreturnedAssets,
          suspensionDraftCount: draftCount,
        },
        billMismatches: billMismatches.map((line) => ({
          id: line.id,
          billId: line.billId,
          month: line.bill.month,
          assetId: line.assetId,
          number: maskNumber(line.rawNumber) ?? line.rawNumber,
          billedAmount: Number(line.billedAmount),
          expectedAmount: Number(line.expectedAmount),
          category: line.category,
          reason: line.reason,
        })),
        summary: {
          approvalsWaitingCount: approvalsWaiting.length,
          overdueEmployeesCount: overdueByEmployee.length,
          overdueAssetsCount: overdueAssets.length,
          needsDecisionCount: badAssets.length + unreturnedAssets.length,
          billMismatchesCount: billMismatches.length,
        },
      };
    },
  );
}
