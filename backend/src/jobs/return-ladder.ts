import {
  AssetStatus,
  NotificationChannel,
  NotificationStatus,
  Prisma,
  ReminderStage,
  type PrismaClient,
} from "@prisma/client";
import { DAY_MS, getLadderSettings, type LadderSettings } from "../lib/ladder.js";

export const RETURN_LADDER_QUEUE = "return-ladder";

export interface TriggeredLadderStep {
  assetId: string;
  employeeId: string;
  stage: ReminderStage;
  daysPastDue: number;
}

const STAGE_DESCRIPTIONS: Record<
  ReminderStage,
  (assetId: string, employeeName: string, department: string) => { action: string; details: string }
> = {
  [ReminderStage.DUE]: (assetId, employeeName) => ({
    action: "Reminder sent",
    details: `Due-date WhatsApp reminder queued for ${employeeName} (${assetId})`,
  }),
  [ReminderStage.OVERDUE_3D]: (assetId, employeeName, department) => ({
    action: "Reminder sent",
    details: `+3 days overdue reminder queued for ${employeeName} (${assetId}); department head (${department}) copied`,
  }),
  [ReminderStage.NOT_RESPONDING_7D]: (assetId, employeeName) => ({
    action: "Escalated",
    details: `${assetId} marked NOT_RESPONDING (+7 days overdue) for ${employeeName}; surfaced in To do`,
  }),
  [ReminderStage.UNRETURNED_14D]: (assetId, employeeName) => ({
    action: "Escalated",
    details: `${assetId} marked UNRETURNED (+14 days overdue) for ${employeeName}; no-dues on hold and flagged for suspension review`,
  }),
};

function stagesForDaysPastDue(daysPastDue: number, settings: LadderSettings): ReminderStage[] {
  const stages: ReminderStage[] = [];
  if (daysPastDue >= settings.dueDaysOffset) stages.push(ReminderStage.DUE);
  if (daysPastDue >= settings.secondReminderDays) stages.push(ReminderStage.OVERDUE_3D);
  if (daysPastDue >= settings.notRespondingDays) stages.push(ReminderStage.NOT_RESPONDING_7D);
  if (daysPastDue >= settings.unreturnedDays) stages.push(ReminderStage.UNRETURNED_14D);
  return stages;
}

/**
 * Evaluates all ISSUED assets against the configurable return ladder at `now`.
 * Idempotent per (assetId, employeeId, dueDate, stage) — each ladder step is logged at most once.
 */
export async function runReturnLadder(
  prisma: PrismaClient,
  now: Date = new Date(),
): Promise<{ checkedAssets: number; triggeredSteps: TriggeredLadderStep[] }> {
  const settings = await getLadderSettings(prisma);

  const issuedAssets = await prisma.asset.findMany({
    where: {
      status: AssetStatus.ISSUED,
      dueDate: { not: null },
      holderId: { not: null },
    },
    include: {
      holder: {
        select: {
          id: true,
          name: true,
          employeeId: true,
          department: true,
          optedOut: true,
        },
      },
    },
  });

  const triggeredSteps: TriggeredLadderStep[] = [];

  for (const asset of issuedAssets) {
    if (!asset.dueDate || !asset.holder) continue;

    const daysPastDue = Math.floor((now.getTime() - asset.dueDate.getTime()) / DAY_MS);
    const stages = stagesForDaysPastDue(daysPastDue, settings);
    if (stages.length === 0) continue;

    for (const stage of stages) {
      try {
        const created = await prisma.$transaction(async (tx) => {
          const existing = await tx.reminder.findUnique({
            where: {
              assetId_employeeId_dueDate_stage: {
                assetId: asset.id,
                employeeId: asset.holder!.id,
                dueDate: asset.dueDate!,
                stage,
              },
            },
          });

          if (existing) {
            return false;
          }

          await tx.reminder.create({
            data: {
              assetId: asset.id,
              employeeId: asset.holder!.id,
              stage,
              dueDate: asset.dueDate!,
              sentAt: now,
            },
          });

          if (!asset.holder!.optedOut) {
            await tx.notification.create({
              data: {
                employeeId: asset.holder!.id,
                channel: NotificationChannel.WHATSAPP,
                template: `ladder_${stage.toLowerCase()}`,
                payload: {
                  assetId: asset.id,
                  stage,
                  dueDate: asset.dueDate!.toISOString(),
                  ccDepartmentHead: stage === ReminderStage.OVERDUE_3D,
                  noDuesOnHold: stage === ReminderStage.UNRETURNED_14D,
                  reviewForSuspension: stage === ReminderStage.UNRETURNED_14D,
                },
                status: NotificationStatus.PENDING,
              },
            });
          }

          const logSpec = STAGE_DESCRIPTIONS[stage](
            asset.id,
            asset.holder!.name,
            asset.holder!.department,
          );

          await tx.activityLog.create({
            data: {
              action: logSpec.action,
              assetId: asset.id,
              assetRef: asset.id,
              details: logSpec.details,
              actor: "System",
            },
          });

          return true;
        });

        if (created) {
          triggeredSteps.push({
            assetId: asset.id,
            employeeId: asset.holder.id,
            stage,
            daysPastDue,
          });
        }
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
          continue;
        }
        throw err;
      }
    }
  }

  return {
    checkedAssets: issuedAssets.length,
    triggeredSteps,
  };
}
