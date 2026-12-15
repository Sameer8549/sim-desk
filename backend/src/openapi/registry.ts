import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  extendZodWithOpenApi,
} from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { privacyDeleteBodySchema, retentionPolicySchema } from "../routes/privacy.js";

extendZodWithOpenApi(z);

const errorResponseSchema = z
  .object({
    error: z.string(),
  })
  .openapi("ErrorResponse");

const loginBodySchema = z
  .object({
    email: z.string().email(),
    password: z.string().min(8),
  })
  .openapi("LoginRequest");

const createAssetBodySchema = z
  .object({
    type: z.enum(["SIM", "MOBILE"]),
    number: z
      .string()
      .regex(/^\d{10}$/)
      .optional(),
    iccid: z
      .string()
      .regex(/^\d{19,20}$/)
      .optional(),
    operator: z.string().optional(),
    plan: z.string().optional(),
    charge: z.number().nonnegative().optional(),
    registrationDate: z.string().optional(),
    device: z.string().optional(),
    imei: z
      .string()
      .regex(/^\d{15}$/)
      .optional(),
    serial: z.string().optional(),
    purchaseDate: z.string().optional(),
    department: z.string().optional(),
  })
  .openapi("CreateAssetRequest");

const openHandoverSchema = z
  .object({
    assetId: z.string(),
    kind: z.enum(["ISSUE", "RETURN"]).default("ISSUE"),
  })
  .openapi("OpenHandoverRequest");

const verifyHandoverCodeSchema = z
  .object({
    assetId: z.string().optional(),
    token: z.string().optional(),
    code: z.string().regex(/^\d{6}$/),
  })
  .openapi("VerifyHandoverCodeRequest");

const submitEmployeeHandoverSchema = z
  .object({
    name: z.string().min(1),
    employeeId: z.string().regex(/^[A-Za-z0-9-]{3,24}$/),
    department: z.string().min(1),
    designation: z.string().optional(),
    mobile: z.string().regex(/^\d{10}$/),
  })
  .openapi("SubmitEmployeeHandoverRequest");

const analyticsQuerySchema = z
  .object({
    period: z.enum(["thisMonth", "lastMonth", "last3Months", "thisYear", "custom"]).optional(),
    groupBy: z.enum(["month", "department"]).optional(),
    compare: z.enum(["none", "previous"]).optional(),
  })
  .openapi("AnalyticsQuery");

const reportRequestSchema = z
  .object({
    report: z.string(),
    groupBy: z.enum(["none", "month", "department"]).default("none"),
    format: z.enum(["pdf", "xlsx", "csv"]),
    includeFullNumbers: z.boolean().optional(),
    confirmReveal: z.boolean().optional(),
  })
  .openapi("GenerateReportRequest");

const telecomConfirmSchema = z
  .object({
    reason: z.string().min(3),
    confirm: z.literal(true),
  })
  .openapi("TelecomConfirmedActionRequest");

/** Builds the OpenAPI 3.1 document directly from Zod schemas. */
export function generateOpenApiDocument() {
  const registry = new OpenAPIRegistry();

  registry.registerComponent("securitySchemes", "operatorCookie", {
    type: "apiKey",
    in: "cookie",
    name: "simdesk_session",
    description:
      "HttpOnly SameSite=Lax operator session cookie (paired with X-CSRF-Token on mutations).",
  });

  registry.registerComponent("securitySchemes", "handoverCookie", {
    type: "apiKey",
    in: "cookie",
    name: "simdesk_handover",
    description: "15-minute HttpOnly SameSite=Lax employee handover verification cookie.",
  });

  registry.registerPath({
    method: "get",
    path: "/health",
    tags: ["Operations"],
    summary: "Process liveness check",
    responses: {
      200: { description: "Backend process is alive" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/ready",
    tags: ["Operations"],
    summary: "PostgreSQL readiness check",
    responses: {
      200: { description: "Database reachable and ready" },
      503: { description: "Database unreachable" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/metrics",
    tags: ["Operations"],
    summary: "Prometheus exposition metrics endpoint",
    responses: {
      200: { description: "Prometheus text exposition metrics" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/ops/alerts",
    tags: ["Operations"],
    summary: "Inspect failed background jobs, notifications, and bill parse failures",
    security: [{ operatorCookie: [] }],
    responses: {
      200: { description: "Current operational alerts snapshot" },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/auth/login",
    tags: ["Auth"],
    summary: "Sign in as an operator",
    request: { body: { content: { "application/json": { schema: loginBodySchema } } } },
    responses: {
      200: { description: "Signed in; sets httpOnly session cookie and returns CSRF token" },
      401: {
        description: "Invalid credentials",
        content: { "application/json": { schema: errorResponseSchema } },
      },
      429: { description: "Login rate limit exceeded" },
    },
  });

  registry.registerPath({
    method: "get",
    path: "/assets",
    tags: ["Assets"],
    summary: "List masked assets with search, filters, sorting, and pagination",
    security: [{ operatorCookie: [] }],
    responses: { 200: { description: "Paginated masked assets" } },
  });

  registry.registerPath({
    method: "post",
    path: "/assets",
    tags: ["Assets"],
    summary: "Register a SIM or Mobile asset with duplicate & Luhn validation",
    security: [{ operatorCookie: [] }],
    request: { body: { content: { "application/json": { schema: createAssetBodySchema } } } },
    responses: {
      201: { description: "Asset registered" },
      409: { description: "Duplicate number, ICCID, or IMEI" },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/assets/{id}/reveal",
    tags: ["Assets"],
    summary: "Reveal unmasked identifier and append 'Number revealed' log entry",
    security: [{ operatorCookie: [] }],
    responses: { 200: { description: "Unmasked identifier returned and logged" } },
  });

  registry.registerPath({
    method: "get",
    path: "/s/{assetId}",
    tags: ["QR Resolver"],
    summary:
      "Public QR resolver redirecting to code-first handover/transfer/status screens without query secrets",
    request: {
      params: z.object({ assetId: z.string() }),
    },
    responses: {
      302: { description: "Redirect to employee flow with no query secrets" },
      429: { description: "Per-IP or per-asset rate limit exceeded" },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/handovers",
    tags: ["Handovers"],
    summary: "Open an Issue or Return handover and generate a one-time 6-digit code",
    security: [{ operatorCookie: [] }],
    request: { body: { content: { "application/json": { schema: openHandoverSchema } } } },
    responses: { 201: { description: "Handover created with one-time 6-digit code" } },
  });

  registry.registerPath({
    method: "post",
    path: "/public/handovers/verify",
    tags: ["Handovers (Public)"],
    summary:
      "Verify 6-digit code (3 attempts max), issue 15m httpOnly cookie, and return fallback token",
    request: { body: { content: { "application/json": { schema: verifyHandoverCodeSchema } } } },
    responses: {
      200: { description: "Verified; sets handover cookie" },
      400: { description: "Wrong code" },
      410: { description: "Handover expired" },
      423: { description: "Locked after 3 wrong attempts" },
    },
  });

  registry.registerPath({
    method: "post",
    path: "/public/handovers/session/submit",
    tags: ["Handovers (Public)"],
    summary: "Submit verified employee details via cookie session",
    security: [{ handoverCookie: [] }],
    request: {
      body: { content: { "application/json": { schema: submitEmployeeHandoverSchema } } },
    },
    responses: { 200: { description: "Submitted for operator approval" } },
  });

  registry.registerPath({
    method: "post",
    path: "/handovers/{id}/approve",
    tags: ["Handovers"],
    summary: "Atomically approve handover, upsert employee, create assignment, and log action",
    security: [{ operatorCookie: [] }],
    responses: { 200: { description: "Handover approved" } },
  });

  registry.registerPath({
    method: "get",
    path: "/employees/{id}/no-dues",
    tags: ["Returns & Ladder"],
    summary: "Check employee no-dues clearance status and held items",
    security: [{ operatorCookie: [] }],
    responses: { 200: { description: "WAITING or RELEASED with holdings" } },
  });

  registry.registerPath({
    method: "post",
    path: "/bills",
    tags: ["Bills"],
    summary: "Upload multipart telecom bill (PDF/CSV/XLS/XLSX/ODS, max 20 MB)",
    security: [{ operatorCookie: [] }],
    responses: { 201: { description: "Bill uploaded and queued/parsed" } },
  });

  registry.registerPath({
    method: "get",
    path: "/analytics/summary",
    tags: ["Analytics & Reports"],
    summary: "Spend, idle-but-billed, and allocation summary with honest null/low-data states",
    security: [{ operatorCookie: [] }],
    request: { query: analyticsQuerySchema },
    responses: { 200: { description: "Analytics summary metrics" } },
  });

  registry.registerPath({
    method: "post",
    path: "/reports",
    tags: ["Analytics & Reports"],
    summary:
      "Generate filtered PDF, XLSX, or CSV report (logs Report generated & reveal if unmasked)",
    security: [{ operatorCookie: [] }],
    request: { body: { content: { "application/json": { schema: reportRequestSchema } } } },
    responses: { 200: { description: "Binary report download" } },
  });

  registry.registerPath({
    method: "post",
    path: "/telecom/sims/{id}/suspend",
    tags: ["Telecom Adapter"],
    summary:
      "Draft manual Airtel suspension or call Airtel IoT API after explicit operator confirmation",
    security: [{ operatorCookie: [] }],
    request: { body: { content: { "application/json": { schema: telecomConfirmSchema } } } },
    responses: { 200: { description: "Drafted or executed and logged" } },
  });

  registry.registerPath({
    method: "get",
    path: "/privacy/retention",
    tags: ["DPDP Privacy"],
    summary: "Read configurable DPDP Act 2023 retention settings",
    security: [{ operatorCookie: [] }],
    responses: { 200: { description: "Current retention policy" } },
  });

  registry.registerPath({
    method: "put",
    path: "/privacy/retention",
    tags: ["DPDP Privacy"],
    summary: "Update DPDP Act 2023 retention settings",
    security: [{ operatorCookie: [] }],
    request: {
      body: {
        content: {
          "application/json": { schema: retentionPolicySchema.openapi("RetentionPolicy") },
        },
      },
    },
    responses: { 200: { description: "Retention policy saved" } },
  });

  registry.registerPath({
    method: "get",
    path: "/employees/{id}/privacy/export",
    tags: ["DPDP Privacy"],
    summary: "Export all personal data held for a Data Principal (DPDP Act Section 11)",
    security: [{ operatorCookie: [] }],
    responses: { 200: { description: "Structured JSON export bundle; writes audit log" } },
  });

  registry.registerPath({
    method: "post",
    path: "/employees/{id}/privacy/delete",
    tags: ["DPDP Privacy"],
    summary:
      "Anonymize employee personal data once institutional asset custody is cleared (DPDP Act Section 12)",
    security: [{ operatorCookie: [] }],
    request: {
      body: {
        content: {
          "application/json": { schema: privacyDeleteBodySchema.openapi("PrivacyDeleteRequest") },
        },
      },
    },
    responses: {
      200: { description: "Personal data anonymized and audit log written" },
      409: { description: "Employee still holds issued assets or open handovers" },
    },
  });

  const generator = new OpenApiGeneratorV31(registry.definitions);
  return generator.generateDocument({
    openapi: "3.1.0",
    info: {
      title: "SIM Desk API",
      version: "1.0.0",
      description:
        "Institutional SIM and mobile phone inventory, QR/OTP handover, billing comparison, notifications, DPDP privacy, and telecom adapter API for HKBK Group of Institutions.",
    },
    servers: [{ url: "/api", description: "Default frontend proxy path" }],
  });
}
