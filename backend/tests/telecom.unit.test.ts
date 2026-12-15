import { AssetStatus, AssetType, type PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { sha256Hex } from "../src/lib/crypto.js";
import { CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from "../src/lib/session-guard.js";
import {
  AirtelIotProvider,
  createTelecomProvider,
  hasAirtelCredentials,
  ManualProvider,
  TelecomProviderError,
  type TelecomProvider,
} from "../src/telecom/providers.js";

const SESSION_RAW = "unit-telecom-session-token";
const CSRF_TOKEN = "unit-telecom-csrf-token";

function createTelecomPrismaStub() {
  const assets = [
    {
      id: "SIM-0419",
      type: AssetType.SIM,
      status: AssetStatus.LOST,
      number: "9845018201",
      iccid: "8991101234567890123",
    },
    {
      id: "MOB-0184",
      type: AssetType.MOBILE,
      status: AssetStatus.ISSUED,
      number: null,
      iccid: null,
    },
  ];

  const telecomRequests: Array<Record<string, unknown>> = [];
  const activityLogs: Array<Record<string, unknown>> = [];
  let reqSeq = 1;

  const stub = {
    operatorSession: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) => {
        if (where.tokenHash !== sha256Hex(SESSION_RAW)) return null;
        return {
          id: "SES-TEL-1",
          tokenHash: sha256Hex(SESSION_RAW),
          csrfToken: CSRF_TOKEN,
          revokedAt: null,
          expiresAt: new Date(Date.now() + 3_600_000),
          operator: {
            id: "OP-TEL-1",
            email: "operator@hkbk.edu.in",
            name: "Arjun Mehta",
          },
        };
      },
    },
    asset: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        assets.find((a) => a.id === where.id) ?? null,
    },
    telecomRequest: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const row = {
          id: `TEL-${reqSeq++}`,
          ...data,
          confirmedAt: data.confirmedAt ?? now,
          createdAt: now,
        };
        telecomRequests.unshift(row);
        return row;
      },
      findMany: async () => telecomRequests,
    },
    activityLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `LOG-${activityLogs.length + 1}`, ts: new Date(), ...data };
        activityLogs.unshift(row);
        return row;
      },
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(stub),
  };

  return {
    prisma: stub as unknown as PrismaClient,
    state: { telecomRequests, activityLogs },
  };
}

function authHeaders() {
  return {
    cookie: `${SESSION_COOKIE_NAME}=${SESSION_RAW}`,
    [CSRF_HEADER_NAME]: CSRF_TOKEN,
  };
}

const baseEnv = parseEnv({
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://simdesk@localhost:5432/simdesk",
});

describe("Telecom adapter, ManualProvider, AirtelIotProvider stub, and confirmed actions", () => {
  const apps: Array<{ close: () => Promise<void> }> = [];

  afterEach(async () => {
    while (apps.length > 0) {
      await apps.pop()?.close();
    }
  });

  it("defaults to ManualProvider and refuses AirtelIotProvider unless all AIRTEL_* vars exist", async () => {
    const defaultProvider = createTelecomProvider(baseEnv);
    expect(defaultProvider).toBeInstanceOf(ManualProvider);
    expect(defaultProvider.mode).toBe("MANUAL");
    expect(hasAirtelCredentials(baseEnv)).toBe(false);

    const partialEnv = parseEnv({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://simdesk@localhost:5432/simdesk",
      TELECOM_PROVIDER: "airtel",
      AIRTEL_API_BASE_URL: "https://cmp.airtel.example",
    });
    expect(hasAirtelCredentials(partialEnv)).toBe(false);
    expect(() => createTelecomProvider(partialEnv)).toThrowError(TelecomProviderError);

    const fullAirtelEnv = parseEnv({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://simdesk@localhost:5432/simdesk",
      TELECOM_PROVIDER: "airtel",
      AIRTEL_API_BASE_URL: "https://cmp.airtel.example",
      AIRTEL_CLIENT_ID: "client-id-1",
      AIRTEL_CLIENT_SECRET: randomUUID(),
      AIRTEL_ACCOUNT_ID: "acct-1",
    });
    expect(hasAirtelCredentials(fullAirtelEnv)).toBe(true);
    const airtelProvider = createTelecomProvider(fullAirtelEnv);
    expect(airtelProvider).toBeInstanceOf(AirtelIotProvider);
    await expect(airtelProvider.getSimStatus("8991101234567890123")).rejects.toThrowError(
      TelecomProviderError,
    );
    await expect(airtelProvider.suspend("8991101234567890123")).rejects.toThrowError(
      TelecomProviderError,
    );
    await expect(airtelProvider.reactivate("8991101234567890123")).rejects.toThrowError(
      TelecomProviderError,
    );
    await expect(airtelProvider.listSims()).rejects.toThrowError(TelecomProviderError);
  });

  it("works end-to-end with ManualProvider: drafts block/suspend requests with reference and enforces confirmation", async () => {
    const { prisma, state } = createTelecomPrismaStub();
    const app = await buildApp({
      env: baseEnv,
      prisma,
      checkDb: async () => ({ ok: true }),
      logger: false,
    });
    apps.push(app);

    const infoRes = await app.inject({
      method: "GET",
      url: "/telecom/provider",
      headers: authHeaders(),
    });
    expect(infoRes.statusCode).toBe(200);
    expect(infoRes.json()).toEqual({
      provider: "manual",
      mode: "MANUAL",
      airtelConfigured: false,
      confirmationRequired: true,
    });

    const listRes = await app.inject({
      method: "GET",
      url: "/telecom/sims",
      headers: authHeaders(),
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().sims).toEqual([]);

    const statusRes = await app.inject({
      method: "GET",
      url: "/assets/SIM-0419/telecom-status",
      headers: authHeaders(),
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json().status.iccid).toBe("899110•••••••••0123");
    expect(statusRes.json().status.status).toBe("UNKNOWN");

    // Must reject without explicit confirm: true
    const unconfirmedBlock = await app.inject({
      method: "POST",
      url: "/assets/SIM-0419/block",
      headers: authHeaders(),
      payload: {
        reason: "Lost near campus bus stop",
        confirm: false,
      },
    });
    expect(unconfirmedBlock.statusCode).toBe(400);
    expect(state.telecomRequests).toHaveLength(0);
    expect(state.activityLogs).toHaveLength(0);

    // Must reject Mobile asset without SIM ICCID
    const mobBlock = await app.inject({
      method: "POST",
      url: "/assets/MOB-0184/block",
      headers: authHeaders(),
      payload: {
        reason: "Cannot block mobile handset",
        confirm: true,
      },
    });
    expect(mobBlock.statusCode).toBe(400);

    // Confirmed Block with ManualProvider drafts request & logs reference, who, and why
    const blockRes = await app.inject({
      method: "POST",
      url: "/assets/SIM-0419/block",
      headers: authHeaders(),
      payload: {
        reason: "Holder reported SIM lost during admission drive",
        confirm: true,
      },
    });
    expect(blockRes.statusCode).toBe(200);
    const blockBody = blockRes.json();
    expect(blockBody.ok).toBe(true);
    expect(blockBody.request.mode).toBe("MANUAL");
    expect(blockBody.request.action).toBe("BLOCK");
    expect(blockBody.request.status).toBe("DRAFT");
    expect(blockBody.request.reference).toMatch(/^AIRTEL-MAN-BLK-\d{8}-[0-9A-F]{6}$/);
    expect(blockBody.request.iccid).toBe("899110•••••••••0123");
    expect(blockBody.request.draftText).toContain(blockBody.request.reference);
    expect(blockBody.request.confirmedBy).toBe("Arjun Mehta");
    expect(blockBody.request.reason).toBe("Holder reported SIM lost during admission drive");

    expect(state.activityLogs).toHaveLength(1);
    expect(state.activityLogs[0]).toMatchObject({
      action: "Telecom block drafted",
      assetId: "SIM-0419",
      actor: "Arjun Mehta",
    });
    expect(String(state.activityLogs[0].details)).toContain(blockBody.request.reference);
    expect(String(state.activityLogs[0].details)).toContain("Holder reported SIM lost");

    // Confirmed Suspend & Reactivate drafts also work
    const suspendRes = await app.inject({
      method: "POST",
      url: "/assets/SIM-0419/suspend",
      headers: authHeaders(),
      payload: {
        reason: "14+ days unreturned temporary suspension",
        confirm: true,
      },
    });
    expect(suspendRes.statusCode).toBe(200);
    expect(suspendRes.json().request.reference).toMatch(/^AIRTEL-MAN-SUS-/);

    const reactivateRes = await app.inject({
      method: "POST",
      url: "/assets/SIM-0419/reactivate",
      headers: authHeaders(),
      payload: {
        reason: "SIM recovered and verified at desk",
        confirm: true,
      },
    });
    expect(reactivateRes.statusCode).toBe(200);
    expect(reactivateRes.json().request.reference).toMatch(/^AIRTEL-MAN-REA-/);

    const reqList = await app.inject({
      method: "GET",
      url: "/telecom/requests",
      headers: authHeaders(),
    });
    expect(reqList.statusCode).toBe(200);
    expect(reqList.json().requests).toHaveLength(3);
  });

  it("executes suspend, block, reactivate, status, and list through a fake TelecomProvider only after confirmation", async () => {
    const { prisma, state } = createTelecomPrismaStub();
    let simState: "ACTIVE" | "SUSPENDED" | "BLOCKED" = "ACTIVE";

    const fakeProvider: TelecomProvider = {
      name: "fake-cmp",
      mode: "API",
      getSimStatus: vi.fn(async (iccid: string) => ({
        iccid,
        msisdn: "9845018201",
        status: simState,
        plan: "Campus 399",
        provider: "Airtel Fake CMP",
        source: "fake",
        checkedAt: "2026-12-15T10:00:00.000Z",
      })),
      suspend: vi.fn(async (iccid: string, options) => {
        const action = options?.kind === "BLOCK" ? "BLOCK" : "SUSPEND";
        simState = action === "BLOCK" ? "BLOCKED" : "SUSPENDED";
        return {
          ok: true,
          mode: "API",
          provider: "fake-cmp",
          iccid,
          action,
          reference: `CMP-${action}-9001`,
          status: "COMPLETED",
          message: `Remote ${action.toLowerCase()} completed`,
        };
      }),
      reactivate: vi.fn(async (iccid: string) => {
        simState = "ACTIVE";
        return {
          ok: true,
          mode: "API",
          provider: "fake-cmp",
          iccid,
          action: "REACTIVATE",
          reference: "CMP-REA-9002",
          status: "COMPLETED",
          message: "Remote reactivation completed",
        };
      }),
      listSims: vi.fn(async () => [
        {
          iccid: "8991101234567890123",
          msisdn: "9845018201",
          status: simState,
          plan: "Campus 399",
          source: "fake",
          checkedAt: "2026-12-15T10:00:00.000Z",
        },
      ]),
    };

    const app = await buildApp({
      env: baseEnv,
      prisma,
      telecomProvider: fakeProvider,
      checkDb: async () => ({ ok: true }),
      logger: false,
    });
    apps.push(app);

    // Unconfirmed suspend must NEVER call fakeProvider.suspend
    const blockedWithoutConfirm = await app.inject({
      method: "POST",
      url: "/assets/SIM-0419/suspend",
      headers: authHeaders(),
      payload: { reason: "Testing confirmation guard" },
    });
    expect(blockedWithoutConfirm.statusCode).toBe(400);
    expect(fakeProvider.suspend).not.toHaveBeenCalled();

    // Confirmed suspend invokes fakeProvider.suspend once & logs who and why
    const susRes = await app.inject({
      method: "POST",
      url: "/assets/SIM-0419/suspend",
      headers: authHeaders(),
      payload: { reason: "Temporary suspension confirmed by operator", confirm: true },
    });
    expect(susRes.statusCode).toBe(200);
    expect(fakeProvider.suspend).toHaveBeenCalledTimes(1);
    expect(susRes.json().request).toMatchObject({
      mode: "API",
      action: "SUSPEND",
      status: "COMPLETED",
      reference: "CMP-SUSPEND-9001",
    });

    // Confirmed block invokes fakeProvider.suspend with kind BLOCK
    const blkRes = await app.inject({
      method: "POST",
      url: "/assets/SIM-0419/block",
      headers: authHeaders(),
      payload: { reason: "Confirmed permanent lost-SIM bar", confirm: true },
    });
    expect(blkRes.statusCode).toBe(200);
    expect(fakeProvider.suspend).toHaveBeenCalledTimes(2);
    expect(blkRes.json().request.action).toBe("BLOCK");

    // Status & listSims mask sensitive MSISDN + ICCID
    const statusRes = await app.inject({
      method: "GET",
      url: "/assets/SIM-0419/telecom-status",
      headers: authHeaders(),
    });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json().status).toMatchObject({
      iccid: "899110•••••••••0123",
      msisdn: "98450 ••• 201",
      status: "BLOCKED",
    });

    const listRes = await app.inject({
      method: "GET",
      url: "/telecom/sims",
      headers: authHeaders(),
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().sims[0]).toMatchObject({
      iccid: "899110•••••••••0123",
      msisdn: "98450 ••• 201",
    });

    // Reactivate restores ACTIVE via fake provider & logs
    const reaRes = await app.inject({
      method: "POST",
      url: "/assets/SIM-0419/reactivate",
      headers: authHeaders(),
      payload: { reason: "Found lost SIM at reception", confirm: true },
    });
    expect(reaRes.statusCode).toBe(200);
    expect(fakeProvider.reactivate).toHaveBeenCalledTimes(1);
    expect(simState).toBe("ACTIVE");
    expect(state.activityLogs.map((l) => l.action)).toContain("Telecom SIM blocked");
    expect(state.activityLogs.map((l) => l.action)).toContain("Telecom SIM suspended");
    expect(state.activityLogs.map((l) => l.action)).toContain("Telecom SIM reactivated");
  });
});
