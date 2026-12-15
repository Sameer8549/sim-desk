import { AssetStatus, ReminderStage, type PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { runReturnLadder } from "../src/jobs/return-ladder.js";
import {
  computeDaysHeld,
  computeLadderStatus,
  DAY_MS,
  DEFAULT_LADDER_SETTINGS,
  isIssuedButQuiet,
} from "../src/lib/ladder.js";

function createLadderPrismaStub(dueDate: Date) {
  const reminders: Array<{
    assetId: string;
    employeeId: string;
    dueDate: Date;
    stage: ReminderStage;
    sentAt: Date;
  }> = [];
  const notifications: Array<Record<string, unknown>> = [];
  const activityLogs: Array<{ action: string; assetId: string; details: string }> = [];

  const issuedAssets = [
    {
      id: "SIM-0398",
      status: AssetStatus.ISSUED,
      dueDate,
      holderId: "P2",
      holder: {
        id: "P2",
        name: "Rohit Gopalkrishna",
        employeeId: "HKBK-EMP-01842",
        department: "B.Tech",
        optedOut: false,
      },
    },
  ];

  const stub = {
    setting: {
      findUnique: async () => null,
    },
    asset: {
      findMany: async () => issuedAssets,
    },
    reminder: {
      findUnique: async ({
        where,
      }: {
        where: {
          assetId_employeeId_dueDate_stage: {
            assetId: string;
            employeeId: string;
            dueDate: Date;
            stage: ReminderStage;
          };
        };
      }) => {
        const k = where.assetId_employeeId_dueDate_stage;
        return (
          reminders.find(
            (r) =>
              r.assetId === k.assetId &&
              r.employeeId === k.employeeId &&
              r.dueDate.getTime() === k.dueDate.getTime() &&
              r.stage === k.stage,
          ) ?? null
        );
      },
      create: async ({
        data,
      }: {
        data: {
          assetId: string;
          employeeId: string;
          stage: ReminderStage;
          dueDate: Date;
          sentAt: Date;
        };
      }) => {
        reminders.push(data);
        return data;
      },
    },
    notification: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        notifications.push(data);
        return data;
      },
    },
    activityLog: {
      create: async ({ data }: { data: { action: string; assetId: string; details: string } }) => {
        activityLogs.push(data);
        return data;
      },
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(stub),
  };

  return {
    prisma: stub as unknown as PrismaClient,
    state: { reminders, notifications, activityLogs },
  };
}

describe("return ladder helpers and time-travel idempotency", () => {
  it("computes daysHeld, ladderStatus across thresholds, and bill-evidenced quiet flag", () => {
    const due = new Date("2026-12-15T08:00:00Z");
    const issued = new Date("2026-11-15T08:00:00Z");

    expect(computeDaysHeld(issued, issued, new Date("2026-12-15T08:00:00Z"))).toBe(30);
    expect(computeLadderStatus(due, new Date(due.getTime() - 10 * DAY_MS))).toBe("On time");
    expect(computeLadderStatus(due, new Date(due.getTime() - 2 * DAY_MS))).toBe("Due soon");
    expect(computeLadderStatus(due, new Date(due.getTime() + 1 * DAY_MS))).toBe("Overdue");
    expect(computeLadderStatus(due, new Date(due.getTime() + 7 * DAY_MS))).toBe("Not responding");
    expect(computeLadderStatus(due, new Date(due.getTime() + 14 * DAY_MS))).toBe("Unreturned");

    expect(
      computeLadderStatus(due, new Date(due.getTime() + 5 * DAY_MS), {
        ...DEFAULT_LADDER_SETTINGS,
        notRespondingDays: 5,
      }),
    ).toBe("Not responding");

    expect(isIssuedButQuiet([])).toBe(false);
    expect(isIssuedButQuiet([{ billedAmount: 399, reason: null }])).toBe(false);
    expect(isIssuedButQuiet([{ billedAmount: 0, reason: null }])).toBe(true);
    expect(isIssuedButQuiet([{ billedAmount: 399, reason: "Quiet but billed" }])).toBe(true);
  });

  it("advances clock through due, +3d, +7d, and +14d idempotently, logging each step once", async () => {
    const dueDate = new Date("2026-12-01T08:00:00Z");
    const { prisma, state } = createLadderPrismaStub(dueDate);

    // Day -1: nothing triggered
    const beforeDue = await runReturnLadder(prisma, new Date(dueDate.getTime() - DAY_MS));
    expect(beforeDue.triggeredSteps).toHaveLength(0);

    // Day 0: DUE reminder + duplicate run does nothing
    const d0a = await runReturnLadder(prisma, dueDate);
    const d0b = await runReturnLadder(prisma, dueDate);
    expect(d0a.triggeredSteps.map((s) => s.stage)).toEqual([ReminderStage.DUE]);
    expect(d0b.triggeredSteps).toHaveLength(0);

    // Day +3: OVERDUE_3D (department head copied)
    const d3a = await runReturnLadder(prisma, new Date(dueDate.getTime() + 3 * DAY_MS));
    const d3b = await runReturnLadder(prisma, new Date(dueDate.getTime() + 3 * DAY_MS));
    expect(d3a.triggeredSteps.map((s) => s.stage)).toEqual([ReminderStage.OVERDUE_3D]);
    expect(d3b.triggeredSteps).toHaveLength(0);
    expect(
      (state.notifications[1]?.payload as { ccDepartmentHead?: boolean }).ccDepartmentHead,
    ).toBe(true);

    // Day +7: NOT_RESPONDING_7D
    const d7 = await runReturnLadder(prisma, new Date(dueDate.getTime() + 7 * DAY_MS));
    expect(d7.triggeredSteps.map((s) => s.stage)).toEqual([ReminderStage.NOT_RESPONDING_7D]);

    // Day +14: UNRETURNED_14D (no-dues on hold + review for suspension)
    const d14a = await runReturnLadder(prisma, new Date(dueDate.getTime() + 14 * DAY_MS));
    const d14b = await runReturnLadder(prisma, new Date(dueDate.getTime() + 14 * DAY_MS));
    expect(d14a.triggeredSteps.map((s) => s.stage)).toEqual([ReminderStage.UNRETURNED_14D]);
    expect(d14b.triggeredSteps).toHaveLength(0);

    expect(state.reminders).toHaveLength(4);
    expect(state.notifications).toHaveLength(4);
    expect(state.activityLogs).toHaveLength(4);
  });
});
