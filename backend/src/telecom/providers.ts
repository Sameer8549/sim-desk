import { randomBytes } from "node:crypto";
import type { Env } from "../config/env.js";
import { maskIccid, maskNumber } from "../lib/masking.js";

export type TelecomSimLifecycleStatus = "ACTIVE" | "SUSPENDED" | "BLOCKED" | "UNKNOWN";

export interface TelecomSimInfo {
  iccid: string;
  msisdn?: string;
  status: TelecomSimLifecycleStatus;
  plan?: string;
  provider?: string;
  source: "manual" | "airtel" | "fake";
  checkedAt: string;
  message?: string;
}

export interface TelecomActionOptions {
  kind?: "SUSPEND" | "BLOCK";
  reason?: string;
  assetId?: string;
  maskedNumber?: string | null;
  actor?: string;
}

export interface TelecomActionResult {
  ok: boolean;
  mode: "MANUAL" | "API";
  provider: string;
  iccid: string;
  action: "SUSPEND" | "BLOCK" | "REACTIVATE";
  reference: string;
  status: "DRAFT" | "COMPLETED" | "FAILED";
  draftText?: string;
  message: string;
}

export interface TelecomProvider {
  readonly name: string;
  readonly mode: "MANUAL" | "API";
  getSimStatus(iccid: string): Promise<TelecomSimInfo>;
  suspend(iccid: string, options?: TelecomActionOptions): Promise<TelecomActionResult>;
  reactivate(iccid: string, options?: TelecomActionOptions): Promise<TelecomActionResult>;
  listSims(): Promise<TelecomSimInfo[]>;
}

export class TelecomProviderError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "TelecomProviderError";
  }
}

export interface AirtelCredentialsConfig {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  accountId: string;
}

/** Checks whether all required AIRTEL_* environment variables are configured cleanly. */
export function hasAirtelCredentials(env: Partial<Env>): boolean {
  return Boolean(
    env.AIRTEL_API_BASE_URL?.trim() &&
    env.AIRTEL_CLIENT_ID?.trim() &&
    env.AIRTEL_CLIENT_SECRET?.trim() &&
    env.AIRTEL_ACCOUNT_ID?.trim(),
  );
}

function buildManualReference(prefix: "SUS" | "BLK" | "REA"): string {
  const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const suffix = randomBytes(3).toString("hex").toUpperCase();
  return `AIRTEL-MAN-${prefix}-${day}-${suffix}`;
}

/** Default safe provider when no Airtel CMP API access is available: drafts requests & logs references. */
export class ManualProvider implements TelecomProvider {
  public readonly name = "manual";
  public readonly mode = "MANUAL" as const;

  async getSimStatus(iccid: string): Promise<TelecomSimInfo> {
    return {
      iccid: maskIccid(iccid) ?? iccid,
      status: "UNKNOWN",
      provider: "Airtel (Manual)",
      source: "manual",
      checkedAt: new Date().toISOString(),
      message:
        "Manual telecom mode active. Verify live line state in the Airtel corporate portal or with account support.",
    };
  }

  async suspend(iccid: string, options: TelecomActionOptions = {}): Promise<TelecomActionResult> {
    const action = options.kind === "BLOCK" ? "BLOCK" : "SUSPEND";
    const reference = buildManualReference(action === "BLOCK" ? "BLK" : "SUS");
    const maskedIccid = maskIccid(iccid) ?? iccid;
    const actionText =
      action === "BLOCK" ? "LOST SIM BLOCK / HOTLISTING REQUEST" : "TEMPORARY SUSPENSION REQUEST";
    const assetLabel = options.assetId ?? "Registered SIM";
    const numberLine = options.maskedNumber ? `MSISDN: ${options.maskedNumber}\n` : "";
    const reasonText = options.reason?.trim() || "Operator-confirmed telecom action";
    const actorText = options.actor?.trim() || "SIM Desk Operator";

    const draftText = [
      `Subject: [${reference}] ${actionText} - ${assetLabel} (${maskedIccid})`,
      "",
      "Dear Airtel Enterprise Support,",
      "",
      `Please process a ${action === "BLOCK" ? "full lost-SIM block (incoming/outgoing/SMS/data)" : "temporary suspension"} for the following HKBK institutional SIM:`,
      `- Reference: ${reference}`,
      `- Asset ID: ${assetLabel}`,
      `- ICCID (last 4): ${maskedIccid}`,
      numberLine.trimEnd(),
      `- Requested by: ${actorText}`,
      `- Reason: ${reasonText}`,
      "",
      "Please reply with the Airtel ticket number and confirm once active on the network.",
    ]
      .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
      .join("\n");

    return {
      ok: true,
      mode: "MANUAL",
      provider: this.name,
      iccid: maskedIccid,
      action,
      reference,
      status: "DRAFT",
      draftText,
      message:
        action === "BLOCK"
          ? `Block request drafted (${reference}). Send this request to Airtel to complete the block.`
          : `Suspension request drafted (${reference}). Send this request to Airtel to complete the suspension.`,
    };
  }

  async reactivate(
    iccid: string,
    options: TelecomActionOptions = {},
  ): Promise<TelecomActionResult> {
    const reference = buildManualReference("REA");
    const maskedIccid = maskIccid(iccid) ?? iccid;
    const assetLabel = options.assetId ?? "Registered SIM";
    const reasonText = options.reason?.trim() || "Operator-confirmed reactivation";
    const actorText = options.actor?.trim() || "SIM Desk Operator";

    const draftText = [
      `Subject: [${reference}] SIM REACTIVATION REQUEST - ${assetLabel} (${maskedIccid})`,
      "",
      "Dear Airtel Enterprise Support,",
      "",
      "Please reactivate the following HKBK institutional SIM:",
      `- Reference: ${reference}`,
      `- Asset ID: ${assetLabel}`,
      `- ICCID (last 4): ${maskedIccid}`,
      `- Requested by: ${actorText}`,
      `- Reason: ${reasonText}`,
    ].join("\n");

    return {
      ok: true,
      mode: "MANUAL",
      provider: this.name,
      iccid: maskedIccid,
      action: "REACTIVATE",
      reference,
      status: "DRAFT",
      draftText,
      message: `Reactivation request drafted (${reference}). Send this request to Airtel to reactivate.`,
    };
  }

  async listSims(): Promise<TelecomSimInfo[]> {
    return [];
  }
}

/** Stub for Airtel IoT / Connectivity Management Platform (CMP) API; enabled only when AIRTEL_* env vars exist. */
export class AirtelIotProvider implements TelecomProvider {
  public readonly name = "airtel";
  public readonly mode = "API" as const;
  private readonly config: AirtelCredentialsConfig;

  constructor(config: AirtelCredentialsConfig) {
    if (!config.baseUrl || !config.clientId || !config.clientSecret || !config.accountId) {
      throw new TelecomProviderError(
        503,
        "AirtelIotProvider requires AIRTEL_API_BASE_URL, AIRTEL_CLIENT_ID, AIRTEL_CLIENT_SECRET, and AIRTEL_ACCOUNT_ID.",
      );
    }
    this.config = {
      ...config,
      baseUrl: config.baseUrl.replace(/\/$/, ""),
    };
  }

  async getSimStatus(_iccid: string): Promise<TelecomSimInfo> {
    throw new TelecomProviderError(
      501,
      `Airtel IoT / CMP API stub (${this.config.baseUrl}): confirm IoT vs B2B postpaid onboarding and endpoint contract in docs/airtel-requirements.md.`,
    );
  }

  async suspend(_iccid: string): Promise<TelecomActionResult> {
    throw new TelecomProviderError(
      501,
      `Airtel IoT / CMP API suspend stub (${this.config.baseUrl}): API endpoint & temporary bar behavior are unconfirmed; switch TELECOM_PROVIDER=manual or confirm Airtel CMP onboarding.`,
    );
  }

  async reactivate(_iccid: string): Promise<TelecomActionResult> {
    throw new TelecomProviderError(
      501,
      `Airtel IoT / CMP API reactivate stub (${this.config.baseUrl}): switch TELECOM_PROVIDER=manual until Airtel CMP endpoints are verified.`,
    );
  }

  async listSims(): Promise<TelecomSimInfo[]> {
    throw new TelecomProviderError(
      501,
      `Airtel IoT / CMP API listSims stub (${this.config.baseUrl}): awaiting Airtel CMP onboarding confirmation.`,
    );
  }
}

/** Sanitizes provider SIM records so no unmasked MSISDN/ICCID leaks through API responses. */
export function maskTelecomSimInfo(item: TelecomSimInfo): TelecomSimInfo {
  return {
    ...item,
    iccid: maskIccid(item.iccid) ?? item.iccid,
    ...(item.msisdn ? { msisdn: maskNumber(item.msisdn) ?? item.msisdn } : {}),
  };
}

/** Resolves the configured TelecomProvider without ever assuming unconfigured Airtel API access. */
export function createTelecomProvider(env: Env): TelecomProvider {
  if (env.TELECOM_PROVIDER === "airtel") {
    if (!hasAirtelCredentials(env)) {
      throw new TelecomProviderError(
        503,
        "TELECOM_PROVIDER=airtel requires AIRTEL_API_BASE_URL, AIRTEL_CLIENT_ID, AIRTEL_CLIENT_SECRET, and AIRTEL_ACCOUNT_ID.",
      );
    }
    return new AirtelIotProvider({
      baseUrl: env.AIRTEL_API_BASE_URL!.trim(),
      clientId: env.AIRTEL_CLIENT_ID!.trim(),
      clientSecret: env.AIRTEL_CLIENT_SECRET!.trim(),
      accountId: env.AIRTEL_ACCOUNT_ID!.trim(),
    });
  }

  return new ManualProvider();
}
