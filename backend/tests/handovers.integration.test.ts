import { AssetStatus, HandoverState, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { checkDatabaseHealth } from "../src/db/prisma.js";
import { seedDatabase } from "../src/db/seed.js";
import { expireStaleHandovers, startHandoverJobs } from "../src/jobs/handover-expiry.js";
import { HandoverEventBus } from "../src/lib/events.js";
import { createOperatorUser } from "../src/scripts/user-create.js";

const runLive = process.env.LIVE_DB_TEST === "true";

describe.skipIf(!runLive)(
  "PostgreSQL handovers E2E, transfer, pg-boss expiry, and race tests",
  () => {
    const prisma = new PrismaClient();
    const databaseUrl = process.env.DATABASE_URL ?? "postgresql://simdesk@localhost:5432/simdesk";
    const env = parseEnv({
      NODE_ENV: "test",
      DATABASE_URL: databaseUrl,
      CORS_ORIGIN: "http://localhost:8443",
      HANDOVER_TTL_MINUTES: "10",
      DEFAULT_DUE_DAYS: "30",
      LOGIN_RATE_LIMIT_MAX: "100",
      LOGIN_RATE_LIMIT_WINDOW_MS: "60000",
    });

    let cookie = "";
    let csrfToken = "";
    const operatorName = "Handover Integration Operator";

    beforeAll(async () => {
      await seedDatabase(prisma);
      const email = `handover-int-${Date.now()}@hkbk.edu.in`;
      await createOperatorUser(prisma, {
        email,
        name: operatorName,
        password: "OperatorPass123!",
      });

      const app = await buildApp({
        env,
        prisma,
        checkDb: () => checkDatabaseHealth(prisma),
      });
      try {
        const login = await app.inject({
          method: "POST",
          url: "/auth/login",
          payload: { email, password: "OperatorPass123!" },
        });
        cookie = (login.headers["set-cookie"] as string).split(";")[0]!;
        csrfToken = (login.json() as { csrfToken: string }).csrfToken;
      } finally {
        await app.close();
      }
    });

    afterAll(async () => {
      await prisma.$disconnect();
    });

    it("runs full flow: register -> open -> wrong code -> right code -> submit -> approve -> return, verifying asset, assignment, and log", async () => {
      const app = await buildApp({
        env,
        prisma,
        checkDb: () => checkDatabaseHealth(prisma),
      });

      try {
        const suffix = String(Date.now()).slice(-4);
        const regRes = await app.inject({
          method: "POST",
          url: "/assets",
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: {
            type: "SIM",
            number: `984511${suffix}`,
            iccid: `8991101200003211${suffix}`,
            operator: "Airtel",
            plan: "Campus 299",
            charge: 299,
            registrationDate: "2026-12-15",
          },
        });
        expect(regRes.statusCode).toBe(201);
        const assetId = regRes.json().asset.id as string;

        // Open ISSUE handover
        const openRes = await app.inject({
          method: "POST",
          url: "/handovers",
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: { assetId, kind: "ISSUE" },
        });
        expect(openRes.statusCode).toBe(201);
        const { token, code, handover } = openRes.json() as {
          token: string;
          code: string;
          handover: { id: string };
        };

        // Wrong code increments attempts
        const wrongRes = await app.inject({
          method: "POST",
          url: "/public/handovers/verify",
          payload: { assetId, code: code === "111111" ? "222222" : "111111" },
        });
        expect(wrongRes.statusCode).toBe(400);
        expect(wrongRes.json().attemptsRemaining).toBe(2);

        // Right code returns token and marks SCANNED
        const rightRes = await app.inject({
          method: "POST",
          url: "/public/handovers/verify",
          payload: { assetId, code },
        });
        expect(rightRes.statusCode).toBe(200);
        expect(rightRes.json()).toMatchObject({ ok: true, token });

        // Public GET returns masked item in SCANNED state
        const pubGet = await app.inject({
          method: "GET",
          url: `/public/handovers/${token}`,
        });
        expect(pubGet.statusCode).toBe(200);
        expect(pubGet.json().state).toBe(HandoverState.SCANNED);
        expect(pubGet.json().asset.number).toBe(`98451 ••• ${suffix.slice(1)}`);

        // Employee submits details -> FILLED
        const empId = `HKBK-E2E-${suffix}`;
        const subRes = await app.inject({
          method: "POST",
          url: `/public/handovers/${token}/submit`,
          payload: {
            name: "Asha Rao",
            employeeId: empId,
            department: "MBA",
            designation: "Assistant Professor",
            mobile: "9845001122",
          },
        });
        expect(subRes.statusCode).toBe(200);
        expect(subRes.json().state).toBe(HandoverState.FILLED);

        // Waiting panel shows the filled handover
        const waitingRes = await app.inject({
          method: "GET",
          url: "/handovers?open=true",
          headers: { cookie },
        });
        expect(waitingRes.statusCode).toBe(200);
        expect(waitingRes.json().handovers.some((h: { token: string }) => h.token === token)).toBe(
          true,
        );

        // Operator approves -> Asset ISSUED, Assignment created, Employee upserted, ActivityLog written
        const approveRes = await app.inject({
          method: "POST",
          url: `/handovers/${handover.id}/approve`,
          headers: { cookie, "x-csrf-token": csrfToken },
        });
        expect(approveRes.statusCode).toBe(200);
        expect(approveRes.json().asset.status).toBe(AssetStatus.ISSUED);

        const dbAsset = await prisma.asset.findUnique({
          where: { id: assetId },
          include: { holder: true },
        });
        expect(dbAsset?.status).toBe(AssetStatus.ISSUED);
        expect(dbAsset?.holder?.employeeId).toBe(empId);
        expect(dbAsset?.dueDate).not.toBeNull();

        const assignments = await prisma.assignment.findMany({
          where: { assetId },
        });
        expect(assignments).toHaveLength(1);
        expect(assignments[0]?.returnedAt).toBeNull();

        const logs = await prisma.activityLog.findMany({
          where: { assetId },
          orderBy: { ts: "asc" },
        });
        expect(logs.map((l) => l.action)).toEqual([
          "SIM created",
          "Handover opened",
          "Asset issued",
        ]);

        // Open RETURN handover -> verify -> submit -> approve -> restores AVAILABLE
        const retOpen = await app.inject({
          method: "POST",
          url: "/handovers",
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: { assetId, kind: "RETURN" },
        });
        expect(retOpen.statusCode).toBe(201);
        const retData = retOpen.json() as { token: string; code: string; handover: { id: string } };

        await app.inject({
          method: "POST",
          url: "/public/handovers/verify",
          payload: { assetId, code: retData.code },
        });
        await app.inject({
          method: "POST",
          url: `/public/handovers/${retData.token}/submit`,
          payload: {
            name: "Asha Rao",
            employeeId: empId,
            department: "MBA",
            mobile: "9845001122",
          },
        });
        const retApprove = await app.inject({
          method: "POST",
          url: `/handovers/${retData.handover.id}/approve`,
          headers: { cookie, "x-csrf-token": csrfToken },
        });
        expect(retApprove.statusCode).toBe(200);
        expect(retApprove.json().asset.status).toBe(AssetStatus.AVAILABLE);
        expect(retApprove.json().asset.holderId).toBeNull();

        const closedAssignment = await prisma.assignment.findFirst({ where: { assetId } });
        expect(closedAssignment?.returnedAt).not.toBeNull();
      } finally {
        await app.close();
      }
    });

    it("handles two-step transfer preserving the previous assignment", async () => {
      const app = await buildApp({
        env,
        prisma,
        checkDb: () => checkDatabaseHealth(prisma),
      });

      try {
        // Seeded SIM-0419 is ISSUED to P1
        const openTransfer = await app.inject({
          method: "POST",
          url: "/transfers",
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: { assetId: "SIM-0419" },
        });
        expect(openTransfer.statusCode).toBe(201);
        const { transferSession, release, receive } = openTransfer.json() as {
          transferSession: { id: string };
          release: { token: string; code: string };
          receive: { token: string; code: string };
        };

        // Current holder verifies and confirms release
        await app.inject({
          method: "POST",
          url: "/public/handovers/verify",
          payload: { token: release.token, code: release.code },
        });
        const relSub = await app.inject({
          method: "POST",
          url: `/public/handovers/${release.token}/submit`,
          payload: { confirmRelease: true },
        });
        expect(relSub.statusCode).toBe(200);

        // New holder verifies and submits details
        await app.inject({
          method: "POST",
          url: "/public/handovers/verify",
          payload: { token: receive.token, code: receive.code },
        });
        const recSub = await app.inject({
          method: "POST",
          url: `/public/handovers/${receive.token}/submit`,
          payload: {
            name: "Meera Narayan",
            employeeId: "HKBK-EMP-02108",
            department: "B.Tech",
            designation: "Lab Coordinator",
            mobile: "8884792160",
          },
        });
        expect(recSub.statusCode).toBe(200);

        // Single operator approval moves asset and preserves previous assignment
        const appRes = await app.inject({
          method: "POST",
          url: `/transfers/${transferSession.id}/approve`,
          headers: { cookie, "x-csrf-token": csrfToken },
        });
        expect(appRes.statusCode).toBe(200);
        expect(appRes.json().asset.holder.name).toBe("Meera Narayan");

        const allAssignments = await prisma.assignment.findMany({
          where: { assetId: "SIM-0419" },
          orderBy: { createdAt: "asc" },
        });
        expect(allAssignments.length).toBeGreaterThanOrEqual(2);
        const closedPrev = allAssignments.filter((a) => a.returnedAt !== null);
        const openCurr = allAssignments.filter((a) => a.returnedAt === null);
        expect(closedPrev.length).toBeGreaterThanOrEqual(1);
        expect(openCurr).toHaveLength(1);
      } finally {
        await app.close();
      }
    });

    it("handles race conditions: concurrent double approve, approve after expiry, and concurrent double submit", async () => {
      const app = await buildApp({
        env,
        prisma,
        checkDb: () => checkDatabaseHealth(prisma),
      });

      try {
        // Create a fresh asset for race testing
        const suffix = String(Date.now()).slice(-4);
        const reg = await app.inject({
          method: "POST",
          url: "/assets",
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: {
            type: "SIM",
            number: `984522${suffix}`,
            iccid: `8991101200003222${suffix}`,
            operator: "Jio",
            plan: "Campus 399",
            charge: 399,
            registrationDate: "2026-12-15",
          },
        });
        const assetId = reg.json().asset.id as string;

        // 1) Double submit race
        const h1 = await app.inject({
          method: "POST",
          url: "/handovers",
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: { assetId, kind: "ISSUE" },
        });
        const { token: tok1, handover: ho1 } = h1.json() as {
          token: string;
          handover: { id: string };
        };

        const subPayload = {
          name: "Race Employee",
          employeeId: `HKBK-RACE-${suffix}`,
          department: "PU",
          mobile: "9845002233",
        };
        const [subA, subB] = await Promise.all([
          app.inject({
            method: "POST",
            url: `/public/handovers/${tok1}/submit`,
            payload: subPayload,
          }),
          app.inject({
            method: "POST",
            url: `/public/handovers/${tok1}/submit`,
            payload: subPayload,
          }),
        ]);
        expect([subA.statusCode, subB.statusCode].sort()).toEqual([200, 409]);

        // 2) Concurrent two-approvals race
        const [appA, appB] = await Promise.all([
          app.inject({
            method: "POST",
            url: `/handovers/${ho1.id}/approve`,
            headers: { cookie, "x-csrf-token": csrfToken },
          }),
          app.inject({
            method: "POST",
            url: `/handovers/${ho1.id}/approve`,
            headers: { cookie, "x-csrf-token": csrfToken },
          }),
        ]);
        expect([appA.statusCode, appB.statusCode].sort()).toEqual([200, 409]);
        const assignCount = await prisma.assignment.count({ where: { assetId } });
        expect(assignCount).toBe(1);

        // 3) Approve after expiry
        const reg2 = await app.inject({
          method: "POST",
          url: "/assets",
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: {
            type: "SIM",
            number: `984533${suffix}`,
            iccid: `8991101200003233${suffix}`,
            operator: "Vi",
            plan: "Unlimited 349",
            charge: 349,
            registrationDate: "2026-12-15",
          },
        });
        const expAssetId = reg2.json().asset.id as string;
        const h2 = await app.inject({
          method: "POST",
          url: "/handovers",
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: { assetId: expAssetId, kind: "ISSUE" },
        });
        const { token: tok2, handover: ho2 } = h2.json() as {
          token: string;
          handover: { id: string };
        };
        await app.inject({
          method: "POST",
          url: `/public/handovers/${tok2}/submit`,
          payload: subPayload,
        });

        // Backdate expiresAt in DB to simulate expiry
        await prisma.handover.update({
          where: { id: ho2.id },
          data: { expiresAt: new Date(Date.now() - 5_000) },
        });

        const lateApprove = await app.inject({
          method: "POST",
          url: `/handovers/${ho2.id}/approve`,
          headers: { cookie, "x-csrf-token": csrfToken },
        });
        expect(lateApprove.statusCode).toBe(410);

        const persistedHo2 = await prisma.handover.findUnique({ where: { id: ho2.id } });
        expect(persistedHo2?.state).toBe(HandoverState.EXPIRED);
        const expAsset = await prisma.asset.findUnique({ where: { id: expAssetId } });
        expect(expAsset?.status).toBe(AssetStatus.AVAILABLE);
      } finally {
        await app.close();
      }
    });

    it("expires stale handovers via expireStaleHandovers and boots pg-boss worker cleanly", async () => {
      const eventBus = new HandoverEventBus();
      const expiredEvents: string[] = [];
      const unsub = eventBus.onOperator((ev) => {
        if (ev.event === "handover.expired" && ev.token) expiredEvents.push(ev.token);
      });

      const stale = await prisma.handover.create({
        data: {
          token: `stale-${Date.now()}`,
          assetId: "SIM-0042",
          kind: "ISSUE",
          codeHash: "salt:hash",
          state: HandoverState.WAITING,
          expiresAt: new Date(Date.now() - 60_000),
        },
      });

      const jobs = await startHandoverJobs(prisma, databaseUrl, eventBus);
      try {
        const count = await expireStaleHandovers(prisma, eventBus);
        expect(count).toBeGreaterThanOrEqual(1);
        const updated = await prisma.handover.findUnique({ where: { id: stale.id } });
        expect(updated?.state).toBe(HandoverState.EXPIRED);
        expect(expiredEvents).toContain(stale.token);
      } finally {
        unsub();
        await jobs.stop();
      }
    });
  },
);
