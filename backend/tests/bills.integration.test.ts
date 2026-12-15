import { BillStatus, PrismaClient, SavingStatus } from "@prisma/client";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { BILL_NO_USAGE_BANNER } from "../src/bills/constants.js";
import { parseEnv } from "../src/config/env.js";
import { checkDatabaseHealth } from "../src/db/prisma.js";
import { seedDatabase } from "../src/db/seed.js";
import { createOperatorUser } from "../src/scripts/user-create.js";

const runLive = process.env.LIVE_DB_TEST === "true";
const FIXTURES_DIR = path.resolve(process.cwd(), "tests", "fixtures");
const LIVE_UPLOAD_DIR = path.resolve(process.cwd(), ".tmp-live-uploads-bills");

function makeMultipart(
  fields: Record<string, string>,
  file: { name: string; content: Buffer; contentType: string },
) {
  const boundary = "----SimDeskLiveBoundary88219";
  const chunks: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
        "utf8",
      ),
    );
  }
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
      "utf8",
    ),
    file.content,
    Buffer.from(`\r\n--${boundary}--\r\n`, "utf8"),
  );
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(chunks),
  };
}

describe.skipIf(!runLive)(
  "PostgreSQL bills upload, mapping, comparison, savings lifecycle, and scanned PDF",
  () => {
    const prisma = new PrismaClient();
    const env = parseEnv({
      NODE_ENV: "test",
      DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://simdesk@localhost:5432/simdesk",
      CORS_ORIGIN: "http://localhost:8443",
      APP_URL: "http://localhost:8443",
      UPLOAD_DIR: LIVE_UPLOAD_DIR,
    });

    let cookie = "";
    let csrfToken = "";

    beforeAll(async () => {
      await seedDatabase(prisma);
      const email = `bills-live-${Date.now()}@hkbk.edu.in`;
      await createOperatorUser(prisma, {
        email,
        name: "Live Bills Operator",
        password: "BillsLivePass!2026",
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
          payload: { email, password: "BillsLivePass!2026" },
        });
        expect(login.statusCode).toBe(200);
        cookie = String(login.headers["set-cookie"]).split(";")[0]!;
        csrfToken = (login.json() as { csrfToken: string }).csrfToken;
      } finally {
        await app.close();
      }
    });

    afterAll(async () => {
      rmSync(LIVE_UPLOAD_DIR, { recursive: true, force: true });
      await prisma.$disconnect();
    });

    it("executes CSV, XLSX, text PDF, scanned PDF, ColumnMapping reuse, and PENDING->REALISED savings in PostgreSQL", async () => {
      const app = await buildApp({
        env,
        prisma,
        checkDb: () => checkDatabaseHealth(prisma),
      });

      try {
        // Missing month
        const missing = await app.inject({
          method: "GET",
          url: "/bills?month=2025-01",
          headers: { cookie },
        });
        expect(missing.statusCode).toBe(200);
        expect(missing.json().status).toBe("No bill uploaded");
        expect(missing.json().banner).toBe(BILL_NO_USAGE_BANNER);

        // Text PDF upload + parse
        const pdfMp = makeMultipart(
          { month: "2026-08", provider: "Airtel" },
          {
            name: "sample-bill-text.pdf",
            content: readFileSync(path.join(FIXTURES_DIR, "sample-bill-text.pdf")),
            contentType: "application/pdf",
          },
        );
        const pdfRes = await app.inject({
          method: "POST",
          url: "/bills",
          headers: { cookie, "x-csrf-token": csrfToken, "content-type": pdfMp.contentType },
          payload: pdfMp.body,
        });
        expect(pdfRes.statusCode).toBe(201);
        expect(pdfRes.json().initialStatus).toBe(BillStatus.READING);
        expect(pdfRes.json().bill.status).toBe(BillStatus.PARSED);

        // Scanned PDF upload
        const scannedMp = makeMultipart(
          { month: "2026-08" },
          {
            name: "sample-bill-scanned.pdf",
            content: readFileSync(path.join(FIXTURES_DIR, "sample-bill-scanned.pdf")),
            contentType: "application/pdf",
          },
        );
        const scannedRes = await app.inject({
          method: "POST",
          url: "/bills",
          headers: { cookie, "x-csrf-token": csrfToken, "content-type": scannedMp.contentType },
          payload: scannedMp.body,
        });
        expect(scannedRes.statusCode).toBe(201);
        expect(scannedRes.json().bill.status).toBe(BillStatus.SCANNED);

        // Month 1 CSV -> compare -> creates PENDING savings for idle SIM-0381 (8073149552)
        const csvMp = makeMultipart(
          { month: "2026-11", provider: "Jio" },
          {
            name: "sample-bill.csv",
            content: readFileSync(path.join(FIXTURES_DIR, "sample-bill.csv")),
            contentType: "text/csv",
          },
        );
        const csvRes = await app.inject({
          method: "POST",
          url: "/bills",
          headers: { cookie, "x-csrf-token": csrfToken, "content-type": csvMp.contentType },
          payload: csvMp.body,
        });
        expect(csvRes.statusCode).toBe(201);

        const novCompare = await app.inject({
          method: "POST",
          url: `/bills/${csvRes.json().bill.id}/compare`,
          headers: { cookie, "x-csrf-token": csrfToken },
        });
        expect(novCompare.statusCode).toBe(200);
        expect(novCompare.json().banner).toBe(BILL_NO_USAGE_BANNER);

        const idleLine = (novCompare.json().lines as Array<{ id: string; reason: string }>).find(
          (l) => l.reason === "Billed while idle",
        )!;
        expect(idleLine).toBeTruthy();

        const verifyRes = await app.inject({
          method: "POST",
          url: `/bill-lines/${idleLine.id}/verify`,
          headers: { cookie, "x-csrf-token": csrfToken },
          payload: { note: "Verified in PostgreSQL" },
        });
        expect(verifyRes.statusCode).toBe(200);
        expect(verifyRes.json().line.verified).toBe(true);

        // Month 2 XLSX (charge for 8073149552 gone) -> transitions PENDING saving -> REALISED
        const xlsxMp = makeMultipart(
          { month: "2026-12", provider: "Jio" },
          {
            name: "sample-bill.xlsx",
            content: readFileSync(path.join(FIXTURES_DIR, "sample-bill.xlsx")),
            contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          },
        );
        const xlsxRes = await app.inject({
          method: "POST",
          url: "/bills",
          headers: { cookie, "x-csrf-token": csrfToken, "content-type": xlsxMp.contentType },
          payload: xlsxMp.body,
        });
        expect(xlsxRes.statusCode).toBe(201);

        const decCompare = await app.inject({
          method: "POST",
          url: `/bills/${xlsxRes.json().bill.id}/compare`,
          headers: { cookie, "x-csrf-token": csrfToken },
        });
        expect(decCompare.statusCode).toBe(200);
        expect(decCompare.json().summary.savingsRealisedCount).toBeGreaterThanOrEqual(1);

        const savingsRes = await app.inject({
          method: "GET",
          url: "/savings",
          headers: { cookie },
        });
        expect(savingsRes.statusCode).toBe(200);
        expect(
          (savingsRes.json().savings as Array<{ status: string }>).some(
            (s) => s.status === SavingStatus.REALISED,
          ),
        ).toBe(true);
      } finally {
        await app.close();
      }
    });
  },
);
