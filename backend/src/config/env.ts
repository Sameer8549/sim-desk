import { z } from "zod";

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    HOST: z.string().min(1).default("0.0.0.0"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    DATABASE_URL: z
      .string()
      .min(1, "DATABASE_URL is required")
      .refine(
        (value) => value.startsWith("postgres://") || value.startsWith("postgresql://"),
        "DATABASE_URL must be a PostgreSQL connection string",
      ),
    CORS_ORIGIN: z.string().min(1).default("http://localhost:8443"),
    APP_URL: z.string().url().default("http://localhost:8443"),
    PUBLIC_APP_URL: z.string().url().optional(),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    ALLOW_DB_RESET: z.enum(["true", "false"]).optional(),
    COOKIE_SECURE: z.enum(["true", "false"]).optional(),
    COOKIE_DOMAIN: z.string().trim().min(1).optional(),
    SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),
    BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).max(10_485_760).default(1_048_576),
    LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(100).default(5),
    LOGIN_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),
    HANDOVER_TTL_MINUTES: z.coerce.number().int().min(1).max(120).default(10),
    DEFAULT_DUE_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    ENABLE_JOBS: z.enum(["true", "false"]).optional(),
    NOTIFY_PROVIDER: z.enum(["console", "whatsapp", "twilio"]).default("console"),
    QUIET_HOURS_TZ: z.string().min(1).default("Asia/Kolkata"),
    WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
    WHATSAPP_ACCESS_TOKEN: z.string().optional(),
    WHATSAPP_APP_SECRET: z.string().optional(),
    WHATSAPP_VERIFY_TOKEN: z.string().optional(),
    TWILIO_ACCOUNT_SID: z.string().optional(),
    TWILIO_AUTH_TOKEN: z.string().optional(),
    TWILIO_WHATSAPP_FROM: z.string().optional(),
    WEBHOOK_BASE_URL: z.string().url().optional(),
    UPLOAD_DIR: z.string().min(1).default("./uploads"),
    ENABLE_BILL_OCR: z.enum(["true", "false"]).default("false"),
    TELECOM_PROVIDER: z.enum(["manual", "airtel"]).default("manual"),
    AIRTEL_API_BASE_URL: z.string().optional(),
    AIRTEL_CLIENT_ID: z.string().optional(),
    AIRTEL_CLIENT_SECRET: z.string().optional(),
    AIRTEL_ACCOUNT_ID: z.string().optional(),
    ALERT_WEBHOOK_URL: z.string().url().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === "production") {
      if (!data.PUBLIC_APP_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["PUBLIC_APP_URL"],
          message: "PUBLIC_APP_URL is required in production",
        });
      } else if (/^https?:\/\/localhost(?::\d+)?(?:\/|$)/i.test(data.PUBLIC_APP_URL)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["PUBLIC_APP_URL"],
          message: "PUBLIC_APP_URL must not start with http://localhost in production",
        });
      }
    }
  })
  .transform((data) => ({
    ...data,
    PUBLIC_APP_URL: (data.PUBLIC_APP_URL ?? data.APP_URL).replace(/\/$/, ""),
  }));

export type Env = z.infer<typeof envSchema>;

/** Parses and validates runtime environment variables using Zod. */
export function parseEnv(raw: Record<string, string | undefined> = process.env): Env {
  return envSchema.parse(raw);
}
