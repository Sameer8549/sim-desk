import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

export const DAY_MS = 86_400_000;
export const LADDER_SETTING_KEY = "return_ladder";

export const ladderSettingsSchema = z.object({
  dueSoonDays: z.coerce.number().int().min(1).max(30).default(3),
  dueDaysOffset: z.coerce.number().int().min(0).max(30).default(0),
  secondReminderDays: z.coerce.number().int().min(1).max(60).default(3),
  notRespondingDays: z.coerce.number().int().min(1).max(90).default(7),
  unreturnedDays: z.coerce.number().int().min(1).max(180).default(14),
});

export type LadderSettings = z.infer<typeof ladderSettingsSchema>;

export const DEFAULT_LADDER_SETTINGS: LadderSettings = ladderSettingsSchema.parse({});

export type LadderDisplayStatus =
  "On time" | "Due soon" | "Overdue" | "Not responding" | "Unreturned";

/** Loads configurable return-ladder thresholds from Setting or falls back to defaults. */
export async function getLadderSettings(prisma: PrismaClient): Promise<LadderSettings> {
  const row = await prisma.setting.findUnique({
    where: { key: LADDER_SETTING_KEY },
  });
  if (!row) return DEFAULT_LADDER_SETTINGS;
  const parsed = ladderSettingsSchema.safeParse(row.value);
  return parsed.success ? parsed.data : DEFAULT_LADDER_SETTINGS;
}

/** Computes the employee-facing ladder status from dueDate and ladder thresholds. */
export function computeLadderStatus(
  dueDate: Date | null,
  now: Date,
  settings: LadderSettings = DEFAULT_LADDER_SETTINGS,
): LadderDisplayStatus {
  if (!dueDate) return "On time";
  const diffMs = now.getTime() - dueDate.getTime();
  const daysPastDue = Math.floor(diffMs / DAY_MS);

  if (daysPastDue >= settings.unreturnedDays) return "Unreturned";
  if (daysPastDue >= settings.notRespondingDays) return "Not responding";
  if (diffMs > 0) return "Overdue";

  const daysUntilDue = Math.ceil(-diffMs / DAY_MS);
  if (daysUntilDue <= settings.dueSoonDays) return "Due soon";
  return "On time";
}

/** Computes whole days an issued asset has been held. */
export function computeDaysHeld(
  issuedAt: Date | null,
  registeredAt: Date,
  now: Date = new Date(),
): number {
  const start = issuedAt ?? registeredAt;
  return Math.max(0, Math.floor((now.getTime() - start.getTime()) / DAY_MS));
}

/**
 * Marks an asset as "Issued but quiet" ONLY when uploaded bill lines show zero charges
 * or an explicit quiet/no-usage signal. Never transitions status to INACTIVE.
 */
export function isIssuedButQuiet(
  billLines: Array<{ billedAmount: unknown; reason: string | null }>,
): boolean {
  if (!billLines || billLines.length === 0) return false;
  return billLines.some((line) => {
    const amount = Number(line.billedAmount);
    const reason = (line.reason ?? "").toLowerCase();
    return (
      (Number.isFinite(amount) && amount <= 0) ||
      reason.includes("quiet") ||
      reason.includes("no usage")
    );
  });
}
