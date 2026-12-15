import { AssetStatus, AssetType } from "@prisma/client";
import { z } from "zod";

/** Checks a 15-digit IMEI using the Luhn check-digit algorithm (mirrors register/App.tsx). */
export function isValidLuhnImei(value: string): boolean {
  if (!/^\d{15}$/.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < value.length; i++) {
    let digit = Number(value[i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

const STATUS_MAP: Record<string, AssetStatus> = {
  available: AssetStatus.AVAILABLE,
  issued: AssetStatus.ISSUED,
  inactive: AssetStatus.INACTIVE,
  lost: AssetStatus.LOST,
  damaged: AssetStatus.DAMAGED,
};

const TYPE_MAP: Record<string, AssetType> = {
  sim: AssetType.SIM,
  sims: AssetType.SIM,
  mobile: AssetType.MOBILE,
  mobiles: AssetType.MOBILE,
};

/** Normalizes enum or TitleCase AssetStatus strings (e.g. "Available" | "AVAILABLE"). */
export function normalizeAssetStatus(value: string): AssetStatus | undefined {
  return STATUS_MAP[value.trim().toLowerCase()];
}

/** Normalizes enum or plural/TitleCase AssetType strings (e.g. "Mobile" | "SIMs" | "MOBILE"). */
export function normalizeAssetType(value: string): AssetType | undefined {
  return TYPE_MAP[value.trim().toLowerCase()];
}

/** Formats AssetStatus to store.ts TitleCase for human-readable activity logs. */
export function formatStatusLabel(status: AssetStatus): string {
  switch (status) {
    case AssetStatus.AVAILABLE:
      return "Available";
    case AssetStatus.ISSUED:
      return "Issued";
    case AssetStatus.INACTIVE:
      return "Inactive";
    case AssetStatus.LOST:
      return "Lost";
    case AssetStatus.DAMAGED:
      return "Damaged";
  }
}

const assetStatusInputSchema = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const mapped = normalizeAssetStatus(v);
    if (!mapped) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Invalid asset status: ${v}` });
      return z.NEVER;
    }
    return mapped;
  });

const simRegisterSchema = z.object({
  type: z.literal("SIM"),
  number: z
    .string()
    .trim()
    .regex(/^\d{10}$/, "Enter a 10-digit number."),
  iccid: z
    .string()
    .trim()
    .regex(/^\d{19,20}$/, "ICCID must be 19 or 20 digits."),
  operator: z.string().trim().min(1, "Operator is required").max(60),
  plan: z.string().trim().min(1, "Plan name is required").max(120),
  charge: z.coerce.number().finite().min(0, "Charge must be non-negative"),
  registrationDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Registration date must be YYYY-MM-DD"),
  status: assetStatusInputSchema.default("AVAILABLE"),
  department: z.string().trim().min(1).max(80).optional(),
});

const mobileRegisterSchema = z.object({
  type: z.enum(["MOBILE", "Mobile"]).transform(() => "MOBILE" as const),
  device: z.string().trim().min(3, "Enter the device name and model.").max(120),
  imei: z
    .string()
    .trim()
    .refine(isValidLuhnImei, "Enter a valid 15-digit IMEI with its check digit."),
  serial: z
    .string()
    .trim()
    .max(80)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  purchaseDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Purchase date must be YYYY-MM-DD"),
  charge: z.coerce.number().finite().min(0, "Purchase value must be non-negative").optional(),
  status: assetStatusInputSchema.default("AVAILABLE"),
  department: z.string().trim().min(1).max(80).optional(),
});

export const registerAssetBodySchema = z.discriminatedUnion("type", [
  simRegisterSchema,
  mobileRegisterSchema,
]);

export type RegisterAssetInput = z.infer<typeof registerAssetBodySchema>;

export const duplicateCheckQuerySchema = z.object({
  field: z.enum(["number", "iccid", "imei"]),
  value: z.string().trim().min(1).max(32),
});

export const statusPatchBodySchema = z
  .object({
    status: assetStatusInputSchema,
    reason: z.string().trim().max(500).default(""),
  })
  .superRefine((data, ctx) => {
    if (
      (data.status === AssetStatus.LOST || data.status === AssetStatus.DAMAGED) &&
      data.reason.trim().length === 0
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["reason"],
        message: "A reason is required when marking an asset Lost or Damaged.",
      });
    }
  });

export const returnAssetBodySchema = z
  .object({
    note: z.string().trim().min(1).max(500).optional(),
  })
  .optional();

export const listAssetsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  type: z
    .string()
    .trim()
    .optional()
    .transform((v, ctx) => {
      if (!v) return undefined;
      const mapped = normalizeAssetType(v);
      if (!mapped) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Invalid asset type: ${v}` });
        return z.NEVER;
      }
      return mapped;
    }),
  status: z.string().trim().max(40).optional(),
  department: z.string().trim().max(240).optional(),
  operator: z.string().trim().max(160).optional(),
  employee: z.string().trim().max(120).optional(),
  dateType: z.enum(["registration", "issue"]).default("registration"),
  dateFrom: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "dateFrom must be YYYY-MM-DD")
    .optional(),
  dateTo: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "dateTo must be YYYY-MM-DD")
    .optional(),
  sortBy: z.enum(["registeredAt", "issuedAt", "id", "status", "charge"]).default("registeredAt"),
  sortDir: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
