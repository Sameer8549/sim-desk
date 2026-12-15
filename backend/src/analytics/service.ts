import { AssetStatus, AssetType, BillStatus, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { BILL_NO_USAGE_BANNER } from "../bills/constants.js";

export const analyticsPeriodSchema = z.enum([
  "thisMonth",
  "lastMonth",
  "last3Months",
  "thisYear",
  "custom",
]);
export type AnalyticsPeriod = z.infer<typeof analyticsPeriodSchema>;

export const analyticsGroupBySchema = z.enum(["month", "department"]);
export type AnalyticsGroupBy = z.infer<typeof analyticsGroupBySchema>;

export const analyticsCompareSchema = z.enum(["none", "previous"]);
export type AnalyticsCompare = z.infer<typeof analyticsCompareSchema>;

export const analyticsChartSchema = z.enum(["spend", "idleBilled", "allocation", "returns"]);
export type AnalyticsChart = z.infer<typeof analyticsChartSchema>;

export const analyticsQuerySchema = z.object({
  period: analyticsPeriodSchema.default("last3Months"),
  from: z
    .string()
    .trim()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "from must be YYYY-MM")
    .optional(),
  to: z
    .string()
    .trim()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "to must be YYYY-MM")
    .optional(),
  groupBy: analyticsGroupBySchema.default("month"),
  compare: analyticsCompareSchema.default("none"),
  now: z.string().datetime().optional(),
});

export const analyticsSeriesQuerySchema = analyticsQuerySchema.extend({
  chart: analyticsChartSchema.default("spend"),
});

function formatMonth(year: number, month1Based: number): string {
  return `${year}-${String(month1Based).padStart(2, "0")}`;
}

function addMonths(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split("-");
  const y = Number(yStr);
  const m = Number(mStr) - 1 + delta;
  const targetYear = y + Math.floor(m / 12);
  const targetMonth = ((m % 12) + 12) % 12;
  return formatMonth(targetYear, targetMonth + 1);
}

export function enumerateMonths(fromYm: string, toYm: string): string[] {
  const months: string[] = [];
  let cursor = fromYm;
  for (let i = 0; i < 36; i++) {
    months.push(cursor);
    if (cursor === toYm) break;
    cursor = addMonths(cursor, 1);
    if (cursor > toYm) break;
  }
  return months;
}

export function monthStartDate(ym: string): Date {
  return new Date(`${ym}-01T00:00:00.000Z`);
}

export function monthEndDate(ym: string): Date {
  const [yStr, mStr] = ym.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  // Day 0 of next month is last day of current month
  const d = new Date(Date.UTC(y, m, 0, 23, 59, 59, 999));
  return d;
}

export function monthLastDayYmd(ym: string): string {
  return monthEndDate(ym).toISOString().slice(0, 10);
}

/** Resolves selected period and equal-length previous period as arrays of YYYY-MM strings. */
export function resolveAnalyticsMonths(options: {
  period: AnalyticsPeriod;
  from?: string;
  to?: string;
  now?: Date;
}): { months: string[]; previousMonths: string[] } {
  const now = options.now ?? new Date();
  const currentYm = formatMonth(now.getUTCFullYear(), now.getUTCMonth() + 1);

  let months: string[];
  switch (options.period) {
    case "thisMonth":
      months = [currentYm];
      break;
    case "lastMonth": {
      months = [addMonths(currentYm, -1)];
      break;
    }
    case "thisYear": {
      const jan = `${now.getUTCFullYear()}-01`;
      months = enumerateMonths(jan, currentYm);
      break;
    }
    case "custom": {
      const from = options.from ?? addMonths(currentYm, -2);
      const to = options.to ?? currentYm;
      months = from <= to ? enumerateMonths(from, to) : enumerateMonths(to, from);
      break;
    }
    case "last3Months":
    default: {
      months = [addMonths(currentYm, -2), addMonths(currentYm, -1), currentYm];
      break;
    }
  }

  const len = months.length;
  const first = months[0]!;
  const previousMonths = enumerateMonths(addMonths(first, -len), addMonths(first, -1));
  return { months, previousMonths };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function formatMoneyChange(delta: number): string {
  const rounded = round2(delta);
  const sign = rounded >= 0 ? "+" : "−";
  return `${sign}₹${Math.abs(rounded).toLocaleString("en-IN")} vs previous period`;
}

function formatPercentChange(delta: number): string {
  const rounded = round2(delta);
  const sign = rounded >= 0 ? "+" : "−";
  return `${sign}${Math.abs(rounded)}% vs previous period`;
}

const IDLE_EXCEPTION_REASONS = new Set(["Billed while idle", "Unexpected charge"]);

/** Computes /analytics/summary with honest NO_BILL and NEEDS_MORE_BILLS states. */
export async function getAnalyticsSummary(
  prisma: PrismaClient,
  query: z.infer<typeof analyticsQuerySchema>,
) {
  const now = query.now ? new Date(query.now) : new Date();
  const { months, previousMonths } = resolveAnalyticsMonths({
    period: query.period,
    from: query.from,
    to: query.to,
    now,
  });

  const allRelevantMonths = Array.from(new Set([...months, ...previousMonths]));

  const [bills, totalComparedBills, assets] = await Promise.all([
    prisma.bill.findMany({
      where: {
        status: BillStatus.COMPARED,
        month: { in: allRelevantMonths },
      },
      include: {
        lines: {
          include: {
            asset: {
              select: { id: true, department: true, status: true },
            },
          },
        },
      },
      orderBy: { month: "asc" },
    }),
    prisma.bill.count({
      where: { status: BillStatus.COMPARED },
    }),
    prisma.asset.findMany({
      select: {
        id: true,
        type: true,
        status: true,
        department: true,
        dueDate: true,
      },
    }),
  ]);

  const currentMonthSet = new Set(months);
  const prevMonthSet = new Set(previousMonths);
  const currentBills = bills.filter((b) => currentMonthSet.has(b.month));
  const prevBills = bills.filter((b) => prevMonthSet.has(b.month));

  const issuedSims = assets.filter(
    (a) => a.type === AssetType.SIM && a.status === AssetStatus.ISSUED,
  );
  const totalAssets = assets.length;
  const issuedAssetsCount = assets.filter((a) => a.status === AssetStatus.ISSUED).length;
  const availableAssetsCount = assets.filter((a) => a.status === AssetStatus.AVAILABLE).length;
  const overdueAssetsCount = assets.filter(
    (a) =>
      a.status === AssetStatus.ISSUED && a.dueDate !== null && a.dueDate.getTime() < now.getTime(),
  ).length;

  const percentIssued = totalAssets > 0 ? round2((issuedAssetsCount / totalAssets) * 100) : 0;
  const percentAvailable = totalAssets > 0 ? round2((availableAssetsCount / totalAssets) * 100) : 0;
  const percentOverdue = totalAssets > 0 ? round2((overdueAssetsCount / totalAssets) * 100) : 0;

  const hasCurrentBill = currentBills.length > 0;
  const hasPreviousBill = prevBills.length > 0;
  const hasEnoughBillsForCompare = totalComparedBills >= 2 && hasCurrentBill && hasPreviousBill;

  function summarizeBillGroup(group: typeof currentBills) {
    if (group.length === 0) return null;
    const distinctMonths = new Set(group.map((b) => b.month)).size || 1;
    const totalSpend = group.reduce((sum, b) => sum + Number(b.totalBilled), 0);
    const monthlySpend = round2(totalSpend / distinctMonths);
    const costPerIssuedSim =
      issuedSims.length > 0 ? round2(monthlySpend / issuedSims.length) : null;
    const idleLines = group.flatMap((b) =>
      b.lines.filter((l) => l.reason && IDLE_EXCEPTION_REASONS.has(l.reason)),
    );
    const idleButBilledAmount = round2(
      idleLines.reduce((sum, l) => sum + Number(l.billedAmount), 0) / distinctMonths,
    );
    return {
      totalSpend: round2(totalSpend),
      monthlySpend,
      costPerIssuedSim,
      idleButBilledAmount,
      idleLineCount: idleLines.length,
    };
  }

  const curStats = summarizeBillGroup(currentBills);
  const prevStats = summarizeBillGroup(prevBills);

  const state: "NO_BILL" | "NEEDS_MORE_BILLS" | "READY" = !hasCurrentBill
    ? "NO_BILL"
    : totalComparedBills < 2
      ? "NEEDS_MORE_BILLS"
      : "READY";

  const statusMessage =
    state === "NO_BILL"
      ? "No bill uploaded"
      : state === "NEEDS_MORE_BILLS"
        ? "Needs more bills"
        : null;

  const comparisonLabel = !hasCurrentBill
    ? "No bill uploaded"
    : !hasEnoughBillsForCompare
      ? "Needs more bills"
      : null;

  const spendDelta =
    curStats && prevStats && hasEnoughBillsForCompare
      ? round2(curStats.monthlySpend - prevStats.monthlySpend)
      : null;
  const costDelta =
    curStats?.costPerIssuedSim !== null &&
    curStats?.costPerIssuedSim !== undefined &&
    prevStats?.costPerIssuedSim !== null &&
    prevStats?.costPerIssuedSim !== undefined &&
    hasEnoughBillsForCompare
      ? round2(curStats.costPerIssuedSim - prevStats.costPerIssuedSim)
      : null;
  const idleDelta =
    curStats && prevStats && hasEnoughBillsForCompare
      ? round2(curStats.idleButBilledAmount - prevStats.idleButBilledAmount)
      : null;

  return {
    period: query.period,
    groupBy: query.groupBy,
    compare: query.compare,
    months,
    previousMonths,
    state,
    statusMessage,
    banner: BILL_NO_USAGE_BANNER,
    metrics: {
      monthlySpend: {
        value: curStats ? curStats.monthlySpend : null,
        totalPeriodSpend: curStats ? curStats.totalSpend : null,
        statusMessage: !hasCurrentBill
          ? "No bill uploaded"
          : state === "NEEDS_MORE_BILLS"
            ? "Needs more bills"
            : null,
        change: query.compare === "previous" || spendDelta !== null ? spendDelta : null,
        changeLabel:
          comparisonLabel ??
          (spendDelta !== null ? formatMoneyChange(spendDelta) : "Needs more bills"),
        howCalculated:
          "Total actual charges in compared provider bills divided by billed months in the selected period.",
      },
      costPerIssuedSim: {
        value: curStats ? curStats.costPerIssuedSim : null,
        statusMessage: !hasCurrentBill
          ? "No bill uploaded"
          : state === "NEEDS_MORE_BILLS"
            ? "Needs more bills"
            : null,
        change: query.compare === "previous" || costDelta !== null ? costDelta : null,
        changeLabel:
          comparisonLabel ??
          (costDelta !== null ? formatMoneyChange(costDelta) : "Needs more bills"),
        howCalculated:
          "Monthly billed spend divided by the count of currently issued SIMs in inventory.",
      },
      idleButBilledAmount: {
        value: curStats ? curStats.idleButBilledAmount : null,
        idleLineCount: curStats ? curStats.idleLineCount : 0,
        reviewOnly: true,
        statusMessage: !hasCurrentBill
          ? "No bill uploaded"
          : state === "NEEDS_MORE_BILLS"
            ? "Needs more bills"
            : null,
        change: query.compare === "previous" || idleDelta !== null ? idleDelta : null,
        changeLabel:
          comparisonLabel ??
          (idleDelta !== null
            ? `${formatMoneyChange(idleDelta)} · For review only`
            : "Needs more bills"),
        howCalculated:
          "Total billed charges on idle or unissued SIMs flagged for review. Never auto-deactivates any SIM.",
      },
      allocation: {
        percentIssued,
        percentAvailable,
        percentOverdue,
        counts: {
          total: totalAssets,
          issued: issuedAssetsCount,
          available: availableAssetsCount,
          overdue: overdueAssetsCount,
        },
        change: hasEnoughBillsForCompare ? 0 : null,
        changeLabel: hasEnoughBillsForCompare ? formatPercentChange(0) : "Needs more bills",
        howCalculated:
          "Share of all registered SIMs and mobiles currently Issued, Available, or Issued past their return due date.",
      },
    },
  };
}

export interface AnalyticsSeriesPoint {
  key: string;
  label: string;
  value: number | null;
  secondary?: number | null;
  previousValue?: number | null;
  noBill: boolean;
  statusMessage: string | null;
  filter: Record<string, string>;
}

/** Computes /analytics/series?chart=spend|idleBilled|allocation|returns with plain takeaway & GET /assets filters. */
export async function getAnalyticsSeries(
  prisma: PrismaClient,
  query: z.infer<typeof analyticsSeriesQuerySchema>,
) {
  const now = query.now ? new Date(query.now) : new Date();
  const { months, previousMonths } = resolveAnalyticsMonths({
    period: query.period,
    from: query.from,
    to: query.to,
    now,
  });

  const allRelevantMonths = Array.from(new Set([...months, ...previousMonths]));
  const rangeStart = monthStartDate(months[0]!);
  const rangeEnd = monthEndDate(months[months.length - 1]!);

  const [bills, totalComparedBills, assets, assignments] = await Promise.all([
    prisma.bill.findMany({
      where: {
        status: BillStatus.COMPARED,
        month: { in: allRelevantMonths },
      },
      include: {
        lines: {
          include: {
            asset: { select: { id: true, department: true } },
          },
        },
      },
      orderBy: { month: "asc" },
    }),
    prisma.bill.count({
      where: { status: BillStatus.COMPARED },
    }),
    prisma.asset.findMany({
      select: {
        id: true,
        type: true,
        status: true,
        department: true,
        registeredAt: true,
        issuedAt: true,
      },
    }),
    prisma.assignment.findMany({
      where: {
        returnedAt: { gte: rangeStart, lte: rangeEnd },
      },
      include: {
        asset: { select: { id: true, department: true } },
        employee: { select: { department: true } },
      },
    }),
  ]);

  const currentMonthSet = new Set(months);
  const currentBills = bills.filter((b) => currentMonthSet.has(b.month));
  const prevBills = bills.filter((b) => previousMonths.includes(b.month));
  const hasCurrentBill = currentBills.length > 0;
  const state: "NO_BILL" | "NEEDS_MORE_BILLS" | "READY" = !hasCurrentBill
    ? "NO_BILL"
    : totalComparedBills < 2
      ? "NEEDS_MORE_BILLS"
      : "READY";
  const statusMessage =
    state === "NO_BILL"
      ? "No bill uploaded"
      : state === "NEEDS_MORE_BILLS"
        ? "Needs more bills"
        : null;

  const departments = Array.from(
    new Set(assets.map((a) => a.department).filter((d): d is string => Boolean(d))),
  ).sort();
  if (departments.length === 0) {
    departments.push("Unassigned");
  }

  const points: AnalyticsSeriesPoint[] = [];

  if (query.groupBy === "month") {
    months.forEach((ym, idx) => {
      const monthBills = currentBills.filter((b) => b.month === ym);
      const prevYm = previousMonths[idx];
      const prevMonthBills = prevYm ? prevBills.filter((b) => b.month === prevYm) : [];

      if (query.chart === "spend") {
        if (monthBills.length === 0) {
          points.push({
            key: ym,
            label: ym,
            value: null,
            previousValue: null,
            noBill: true,
            statusMessage: "No bill uploaded",
            filter: { type: "SIM" },
          });
        } else {
          const val = round2(monthBills.reduce((s, b) => s + Number(b.totalBilled), 0));
          const prevVal =
            query.compare === "previous" && prevMonthBills.length > 0 && totalComparedBills >= 2
              ? round2(prevMonthBills.reduce((s, b) => s + Number(b.totalBilled), 0))
              : null;
          points.push({
            key: ym,
            label: ym,
            value: val,
            previousValue: prevVal,
            noBill: false,
            statusMessage: null,
            filter: { type: "SIM" },
          });
        }
      } else if (query.chart === "idleBilled") {
        if (monthBills.length === 0) {
          points.push({
            key: ym,
            label: ym,
            value: null,
            previousValue: null,
            noBill: true,
            statusMessage: "No bill uploaded",
            filter: { type: "SIM" },
          });
        } else {
          const idleSum = round2(
            monthBills
              .flatMap((b) => b.lines)
              .filter((l) => l.reason && IDLE_EXCEPTION_REASONS.has(l.reason))
              .reduce((s, l) => s + Number(l.billedAmount), 0),
          );
          const prevIdle =
            query.compare === "previous" && prevMonthBills.length > 0 && totalComparedBills >= 2
              ? round2(
                  prevMonthBills
                    .flatMap((b) => b.lines)
                    .filter((l) => l.reason && IDLE_EXCEPTION_REASONS.has(l.reason))
                    .reduce((s, l) => s + Number(l.billedAmount), 0),
                )
              : null;
          points.push({
            key: ym,
            label: ym,
            value: idleSum,
            previousValue: prevIdle,
            noBill: false,
            statusMessage: null,
            filter: { type: "SIM" },
          });
        }
      } else if (query.chart === "allocation") {
        const total = assets.length;
        const issued = assets.filter((a) => a.status === AssetStatus.ISSUED).length;
        const available = assets.filter((a) => a.status === AssetStatus.AVAILABLE).length;
        points.push({
          key: ym,
          label: ym,
          value: total > 0 ? round2((issued / total) * 100) : 0,
          secondary: total > 0 ? round2((available / total) * 100) : 0,
          noBill: false,
          statusMessage: null,
          filter: { status: "Issued" },
        });
      } else {
        // returns
        const mStart = monthStartDate(ym).getTime();
        const mEnd = monthEndDate(ym).getTime();
        const count = assignments.filter(
          (a) => a.returnedAt && a.returnedAt.getTime() >= mStart && a.returnedAt.getTime() <= mEnd,
        ).length;
        points.push({
          key: ym,
          label: ym,
          value: count,
          noBill: false,
          statusMessage: null,
          filter: {
            dateType: "issue",
            dateFrom: `${ym}-01`,
            dateTo: monthLastDayYmd(ym),
          },
        });
      }
    });
  } else {
    // groupBy === "department"
    for (const dept of departments) {
      const deptFilter: Record<string, string> = dept === "Unassigned" ? {} : { department: dept };

      if (query.chart === "spend") {
        if (!hasCurrentBill) {
          points.push({
            key: dept,
            label: dept,
            value: null,
            noBill: true,
            statusMessage: "No bill uploaded",
            filter: { type: "SIM", ...deptFilter },
          });
        } else {
          const val = round2(
            currentBills
              .flatMap((b) => b.lines)
              .filter((l) => (l.asset?.department ?? "Unassigned") === dept)
              .reduce((s, l) => s + Number(l.billedAmount), 0),
          );
          points.push({
            key: dept,
            label: dept,
            value: val,
            noBill: false,
            statusMessage: null,
            filter: { type: "SIM", ...deptFilter },
          });
        }
      } else if (query.chart === "idleBilled") {
        if (!hasCurrentBill) {
          points.push({
            key: dept,
            label: dept,
            value: null,
            noBill: true,
            statusMessage: "No bill uploaded",
            filter: { type: "SIM", ...deptFilter },
          });
        } else {
          const val = round2(
            currentBills
              .flatMap((b) => b.lines)
              .filter(
                (l) =>
                  (l.asset?.department ?? "Unassigned") === dept &&
                  l.reason &&
                  IDLE_EXCEPTION_REASONS.has(l.reason),
              )
              .reduce((s, l) => s + Number(l.billedAmount), 0),
          );
          points.push({
            key: dept,
            label: dept,
            value: val,
            noBill: false,
            statusMessage: null,
            filter: { type: "SIM", ...deptFilter },
          });
        }
      } else if (query.chart === "allocation") {
        const deptAssets = assets.filter((a) => (a.department ?? "Unassigned") === dept);
        const total = deptAssets.length;
        const issued = deptAssets.filter((a) => a.status === AssetStatus.ISSUED).length;
        const available = deptAssets.filter((a) => a.status === AssetStatus.AVAILABLE).length;
        points.push({
          key: dept,
          label: dept,
          value: total > 0 ? round2((issued / total) * 100) : 0,
          secondary: total > 0 ? round2((available / total) * 100) : 0,
          noBill: false,
          statusMessage: null,
          filter: { status: "Issued", ...deptFilter },
        });
      } else {
        const count = assignments.filter(
          (a) => (a.asset.department ?? a.employee.department ?? "Unassigned") === dept,
        ).length;
        points.push({
          key: dept,
          label: dept,
          value: count,
          noBill: false,
          statusMessage: null,
          filter: {
            dateType: "issue",
            dateFrom: `${months[0]!}-01`,
            dateTo: monthLastDayYmd(months[months.length - 1]!),
            ...deptFilter,
          },
        });
      }
    }
  }

  const takeaway = buildTakeawaySentence(
    query.chart,
    query.groupBy,
    points,
    hasCurrentBill,
    totalComparedBills,
  );

  return {
    chart: query.chart,
    period: query.period,
    groupBy: query.groupBy,
    compare: query.compare,
    months,
    state,
    statusMessage,
    takeaway,
    banner: BILL_NO_USAGE_BANNER,
    points,
  };
}

function buildTakeawaySentence(
  chart: AnalyticsChart,
  groupBy: AnalyticsGroupBy,
  points: AnalyticsSeriesPoint[],
  hasCurrentBill: boolean,
  totalComparedBills: number,
): string {
  if ((chart === "spend" || chart === "idleBilled") && !hasCurrentBill) {
    return "No bill uploaded for the selected period.";
  }

  const numericPoints = points.filter(
    (p): p is AnalyticsSeriesPoint & { value: number } => p.value !== null,
  );
  const top = numericPoints.reduce<(AnalyticsSeriesPoint & { value: number }) | null>(
    (best, cur) => (!best || cur.value > best.value ? cur : best),
    null,
  );

  if (chart === "spend") {
    if (totalComparedBills < 2) {
      return `Needs more bills for trend comparison; ${top ? `${top.label} billed ₹${top.value.toLocaleString("en-IN")}` : "1 bill uploaded"}.`;
    }
    return top
      ? `${top.label} had the highest spend at ₹${top.value.toLocaleString("en-IN")}.`
      : "No billed spend recorded.";
  }

  if (chart === "idleBilled") {
    const totalIdle = numericPoints.reduce((s, p) => s + p.value, 0);
    return totalIdle > 0 && top
      ? `₹${totalIdle.toLocaleString("en-IN")} was billed on idle or unissued SIMs (highest in ${top.label}), for review only.`
      : "No idle-but-billed charges were found in the uploaded bills.";
  }

  if (chart === "allocation") {
    return top
      ? `${top.label} has ${top.value}% issued inventory (${groupBy === "department" ? "highest share" : "latest snapshot"}).`
      : "No inventory assets registered yet.";
  }

  const totalReturns = numericPoints.reduce((s, p) => s + p.value, 0);
  return totalReturns > 0 && top
    ? `${totalReturns} return${totalReturns === 1 ? "" : "s"} completed in the selected period (peak: ${top.label} with ${top.value}).`
    : "No returns recorded in the selected period.";
}
