import {
  AssetStatus,
  AssetType,
  BillLineCategory,
  BillStatus,
  PrismaClient,
  ReminderStage,
} from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { checkDatabaseHealth } from "../src/db/prisma.js";
import { seedDatabase } from "../src/db/seed.js";
import { runReturnLadder } from "../src/jobs/return-ladder.js";
import { DAY_MS } from "../src/lib/ladder.js";
import { createOperatorUser } from "../src/scripts/user-create.js";

const runLive = process.env.LIVE_DB_TEST === "true";

describe.skipIf(!runLive)(
  "PostgreSQL employees, batch returns, chase, no-dues, todo, and time-travel ladder",
  () => {
    const prisma = new PrismaClient();
    const env = parseEnv({
      NODE_ENV: "test",
      DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://simdesk@localhost:5432/simdesk",
      CORS_ORIGIN: "http://localhost:8443",
      APP_URL: "http://localhost:8443",
      LOGIN_RATE_LIMIT_MAX: "100",
      LOGIN_RATE_LIMIT_WINDOW_MS: "60000",
    });

    let cookie = "";
    let csrfToken = "";

    beforeAll(async () => {
      await seedDatabase(prisma);
      const email = `ladder-int-${Date.now()}@hkbk.edu.in`;
      await createOperatorUser(prisma, {
        email,
        name: "Ladder Integration Operator",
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

    it("lists employees, evaluates quiet from bill lines only, runs multi-item batch return, and updates no-dues", async () => {
      const app = await buildApp({
        env,
        prisma,
        checkDb: () => checkDatabaseHealth(prisma),
      });

      try {
        const suffix = String(Date.now()).slice(-4);
        const empCode = `HKBK-RET-${suffix}`;
        const emp = await prisma.employee.create({
          data: {
            name: "Batch Return Holder",
            employeeId: empCode,
            department: "B.Tech",
            designation: "Lecturer",
            mobile: "9845007788",
          },
        });

        const dueAt = new Date(Date.now() + 10 * DAY_MS);
        const issuedAt = new Date(Date.now() - 12 * DAY_MS);
        const simA = `SIM-91${suffix}`;
        const simB = `SIM-92${suffix}`;

        await prisma.asset.createMany({
          data: [
            {
              id: simA,
              type: AssetType.SIM,
              status: AssetStatus.ISSUED,
              number: `984571${suffix}`,
              iccid: `8991101200003271${suffix}`,
              operator: "Airtel",
              plan: "Campus 299",
              charge: 299,
              department: "B.Tech",
              holderId: emp.id,
              issuedAt,
              dueDate: dueAt,
            },
            {
              id: simB,
              type: AssetType.SIM,
              status: AssetStatus.ISSUED,
              number: `984572${suffix}`,
              iccid: `8991101200003272${suffix}`,
              operator: "Jio",
              plan: "Campus 399",
              charge: 399,
              department: "B.Tech",
              holderId: emp.id,
              issuedAt,
              dueDate: dueAt,
            },
          ],
        });

        await prisma.assignment.createMany({
          data: [
            { assetId: simA, employeeId: emp.id, issuedAt, dueDate: dueAt },
            { assetId: simB, employeeId: emp.id, issuedAt, dueDate: dueAt },
          ],
        });

        // Add bill line marking simA "Quiet but billed" (never auto-sets INACTIVE)
        const bill = await prisma.bill.create({
          data: {
            month: "2026-12",
            fileName: "quiet-test.csv",
            status: BillStatus.COMPARED,
            lineCount: 1,
          },
        });
        await prisma.billLine.create({
          data: {
            billId: bill.id,
            lineNumber: 1,
            rawNumber: `984571${suffix}`,
            assetId: simA,
            billedAmount: 299,
            expectedAmount: 299,
            category: BillLineCategory.MATCHED,
            reason: "Quiet but billed",
          },
        });

        // GET /employees?search=
        const searchRes = await app.inject({
          method: "GET",
          url: `/employees?search=${encodeURIComponent("Batch Return")}`,
          headers: { cookie },
        });
        expect(searchRes.statusCode).toBe(200);
        expect(searchRes.json().employees[0].heldCount).toBe(2);
        expect(searchRes.json().employees[0].mobile).toBe("98450 ••• 788");

        // GET /employees/:id shows ISSUED items, daysHeld, quiet flag, and WAITING no-dues
        const empDetail = await app.inject({
          method: "GET",
          url: `/employees/${emp.id}`,
          headers: { cookie },
        });
        expect(empDetail.statusCode).toBe(200);
        expect(empDetail.json().noDuesStatus).toBe("WAITING");
        const holdingA = empDetail.json().holdings.find((h: { id: string }) => h.id === simA);
        const holdingB = empDetail.json().holdings.find((h: { id: string }) => h.id === simB);
        expect(holdingA.quiet).toBe(true);
        expect(holdingA.status).toBe(AssetStatus.ISSUED); // Never labeled INACTIVE!
        expect(holdingB.quiet).toBe(false);

        // Open multi-item batch return (simA GOOD, simB DAMAGED)
        const openBatch = await app.inject({
          method: "POST",
          url: "/returns",
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: {
            employeeId: emp.id,
            items: [
              { assetId: simA, condition: "GOOD" },
              { assetId: simB, condition: "DAMAGED", damageNote: "SIM tray cracked" },
            ],
          },
        });
        expect(openBatch.statusCode).toBe(201);
        const { batchId, token, code } = openBatch.json() as {
          batchId: string;
          token: string;
          code: string;
        };

        const verify = await app.inject({
          method: "POST",
          url: "/public/returns/verify",
          payload: { token, code },
        });
        expect(verify.statusCode).toBe(200);

        const confirm = await app.inject({
          method: "POST",
          url: `/public/returns/${token}/confirm`,
        });
        expect(confirm.statusCode).toBe(200);

        const approve = await app.inject({
          method: "POST",
          url: `/returns/${batchId}/approve`,
          headers: { cookie, "x-csrf-token": csrfToken },
        });
        expect(approve.statusCode).toBe(200);

        const afterA = await prisma.asset.findUnique({ where: { id: simA } });
        const afterB = await prisma.asset.findUnique({ where: { id: simB } });
        expect(afterA?.status).toBe(AssetStatus.AVAILABLE);
        expect(afterA?.holderId).toBeNull();
        expect(afterB?.status).toBe(AssetStatus.DAMAGED);

        // Simulate employee clearance once damaged item is resolved -> no-dues becomes RELEASED
        await app.inject({
          method: "PATCH",
          url: `/assets/${simB}/status`,
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: { status: "Available", reason: "Replaced at desk" },
        });

        const noDues = await app.inject({
          method: "GET",
          url: `/employees/${emp.id}/no-dues`,
          headers: { cookie },
        });
        expect(noDues.statusCode).toBe(200);
        expect(noDues.json().status).toBe("RELEASED");
        expect(noDues.json().heldCount).toBe(0);
      } finally {
        await app.close();
      }
    });

    it("advances time-travel ladder in PostgreSQL across all 4 steps, supports chase, return-without-employee, suspension draft, and /todo", async () => {
      const app = await buildApp({
        env,
        prisma,
        checkDb: () => checkDatabaseHealth(prisma),
      });

      try {
        const suffix = String(Date.now()).slice(-4);
        const emp = await prisma.employee.create({
          data: {
            name: "Time Travel Holder",
            employeeId: `HKBK-TT-${suffix}`,
            department: "MBA",
            mobile: "9845008899",
          },
        });

        const baseDue = new Date("2026-11-01T08:00:00Z");
        const assetId = `SIM-93${suffix}`;
        await prisma.asset.create({
          data: {
            id: assetId,
            type: AssetType.SIM,
            status: AssetStatus.ISSUED,
            number: `984573${suffix}`,
            iccid: `8991101200003273${suffix}`,
            operator: "Vi",
            plan: "Unlimited 349",
            charge: 349,
            department: "MBA",
            holderId: emp.id,
            issuedAt: new Date(baseDue.getTime() - 30 * DAY_MS),
            dueDate: baseDue,
          },
        });
        await prisma.assignment.create({
          data: {
            assetId,
            employeeId: emp.id,
            issuedAt: new Date(baseDue.getTime() - 30 * DAY_MS),
            dueDate: baseDue,
          },
        });

        // Time-travel through each step (twice each to assert DB-level idempotency)
        const step0 = await runReturnLadder(prisma, baseDue);
        expect(
          step0.triggeredSteps.filter((s) => s.assetId === assetId).map((s) => s.stage),
        ).toEqual([ReminderStage.DUE]);
        const step0Repeat = await runReturnLadder(prisma, baseDue);
        expect(step0Repeat.triggeredSteps.filter((s) => s.assetId === assetId)).toHaveLength(0);

        const step3 = await runReturnLadder(prisma, new Date(baseDue.getTime() + 3 * DAY_MS));
        expect(
          step3.triggeredSteps.filter((s) => s.assetId === assetId).map((s) => s.stage),
        ).toEqual([ReminderStage.OVERDUE_3D]);

        const step7 = await runReturnLadder(prisma, new Date(baseDue.getTime() + 7 * DAY_MS));
        expect(
          step7.triggeredSteps.filter((s) => s.assetId === assetId).map((s) => s.stage),
        ).toEqual([ReminderStage.NOT_RESPONDING_7D]);

        const step14 = await runReturnLadder(prisma, new Date(baseDue.getTime() + 14 * DAY_MS));
        expect(
          step14.triggeredSteps.filter((s) => s.assetId === assetId).map((s) => s.stage),
        ).toEqual([ReminderStage.UNRETURNED_14D]);

        const reminderRows = await prisma.reminder.findMany({ where: { assetId } });
        expect(reminderRows).toHaveLength(4);

        // Configurable ladder settings
        const putSettings = await app.inject({
          method: "PUT",
          url: "/settings/ladder",
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: {
            dueSoonDays: 3,
            dueDaysOffset: 0,
            secondReminderDays: 3,
            notRespondingDays: 7,
            unreturnedDays: 14,
          },
        });
        expect(putSettings.statusCode).toBe(200);

        // Operator chase
        const chase = await app.inject({
          method: "POST",
          url: `/assets/${assetId}/chase`,
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: { mode: "call", note: "Called twice, unreachable" },
        });
        expect(chase.statusCode).toBe(200);

        // Suspension draft (draft only, asset remains ISSUED)
        const draft = await app.inject({
          method: "POST",
          url: `/assets/${assetId}/suspension-draft`,
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: { reason: "14+ days unreturned" },
        });
        expect(draft.statusCode).toBe(201);
        expect(draft.json().draft.status).toBe("DRAFT");
        expect((await prisma.asset.findUnique({ where: { id: assetId } }))?.status).toBe(
          AssetStatus.ISSUED,
        );

        // GET /todo surfaces overdue grouped by employee, unreturned review, and bill mismatches
        const todo = await app.inject({
          method: "GET",
          url: "/todo",
          headers: { cookie },
        });
        expect(todo.statusCode).toBe(200);
        expect(
          todo
            .json()
            .overdueByEmployee.some(
              (g: { employeeId: string; assetIds: string[] }) =>
                g.employeeId === emp.id && g.assetIds.includes(assetId),
            ),
        ).toBe(true);
        expect(
          todo
            .json()
            .needsDecision.unreturnedForSuspensionReview.some(
              (a: { id: string }) => a.id === assetId,
            ),
        ).toBe(true);

        // Return without employee -> dept head one-tap confirmation link
        const rwe = await app.inject({
          method: "POST",
          url: `/assets/${assetId}/return-without-employee`,
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: { reason: "Employee left campus; SIM handed to HOD" },
        });
        expect(rwe.statusCode).toBe(201);
        const { token: deptToken, confirmUrl } = rwe.json() as {
          token: string;
          confirmUrl: string;
        };
        expect(confirmUrl).toContain(deptToken);

        const deptConfirm = await app.inject({
          method: "POST",
          url: `/public/dept-head/confirm/${deptToken}`,
        });
        expect(deptConfirm.statusCode).toBe(200);
        expect(deptConfirm.json().asset.status).toBe(AssetStatus.AVAILABLE);

        // One-tap link cannot be reused
        const deptReuse = await app.inject({
          method: "POST",
          url: `/public/dept-head/confirm/${deptToken}`,
        });
        expect(deptReuse.statusCode).toBe(409);
      } finally {
        await app.close();
      }
    });
  },
);
