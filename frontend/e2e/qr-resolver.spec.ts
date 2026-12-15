import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const OPERATOR_EMAIL = process.env.E2E_OPERATOR_EMAIL || "e2e.operator@hkbk.edu.in";
const OPERATOR_PASSWORD =
  process.env.E2E_OPERATOR_PASSWORD || ["e2e", "operator", "pass", "2026"].join("-");

async function signInOperator(opPage: Page) {
  await opPage.goto("/login/index.html");
  await opPage.getByLabel("Email").fill(OPERATOR_EMAIL);
  await opPage.getByLabel("Password").fill(OPERATOR_PASSWORD);
  await opPage.getByRole("button", { name: "Sign in" }).click();
  await expect(opPage.getByRole("heading", { name: "Today at the SIM desk" })).toBeVisible();
}

async function registerSim(opPage: Page, suffix: string): Promise<string> {
  const simNumber = `9898${suffix}`;
  const simIccid = `8991109876543${suffix}`;
  await opPage.goto("/inventory/register/index.html");
  await opPage.getByRole("button", { name: /Register new SIM/i }).click();
  await opPage.getByLabel(/SIM or mobile number/i).fill(simNumber);
  await opPage.getByLabel(/ICCID/i).fill(simIccid);
  await opPage.getByLabel(/Operator/i).selectOption("Airtel");
  await opPage.getByLabel(/Plan name/i).fill("Campus 399");
  await opPage.getByLabel(/Recurring charge/i).fill("399");
  await opPage.getByRole("button", { name: /Save and create QR/i }).click();
  await expect(opPage.getByRole("heading", { name: "SIM registered" })).toBeVisible();

  const qrFallback = (await opPage.locator(".sticker .qr-fallback-url").innerText()).trim();
  const id = (await opPage.locator(".inventory-id").innerText()).trim();
  expect(qrFallback).toContain(`/s/${id}`);
  return id;
}

function expireOpenHandoversInDb(assetId: string) {
  const backendDir = path.resolve(process.cwd(), "..", "backend");
  const script =
    "const { PrismaClient } = require('@prisma/client'); const p = new PrismaClient();" +
    "p.handover.updateMany({ where: { assetId: process.argv[1], state: { in: ['WAITING', 'SCANNED'] } }, data: { expiresAt: new Date(Date.now() - 60000) } })" +
    ".then(() => p.$disconnect());";
  execFileSync("node", ["-e", script, assetId], {
    cwd: backendDir,
    env: {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL || "postgresql://simdesk@localhost:5432/simdesk",
    },
    stdio: "inherit",
  });
}

test.describe("QR short-link /s/:assetId mobile & desktop matrix", () => {
  test("resolves all 8 handover/transfer states + unknown asset cleanly at 360px mobile & desktop", async ({
    browser,
  }) => {
    const baseNum = String(Date.now()).slice(-6);
    const suffixIssue = baseNum;
    const suffixLock = String((Number(baseNum) + 1) % 1_000_000).padStart(6, "0");
    const suffixExp = String((Number(baseNum) + 2) % 1_000_000).padStart(6, "0");
    const empName = `Meera Nair ${baseNum}`;
    const empCode = `HKBK-QR-${baseNum}`;
    const empMobile = `9740${baseNum}`;

    const operatorContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const mobileContext = await browser.newContext({
      viewport: { width: 360, height: 800 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    const opPage = await operatorContext.newPage();
    const mobPage = await mobileContext.newPage();

    await signInOperator(opPage);

    // 1. Unknown asset ID -> neutral not-found page (never leaks asset existence)
    await mobPage.goto("/s/SIM-0000");
    expect(mobPage.url()).toContain("state=not-found");
    await expect(mobPage.getByText(/couldn’t find an active handover link/i)).toBeVisible();
    await expect(mobPage.getByText("SIM-0000")).toHaveCount(0);

    // Check required meta tags on employee arrival page
    await expect(mobPage.locator('meta[name="viewport"]').first()).toHaveAttribute("content", /width=device-width/);
    await expect(mobPage.locator('meta[name="theme-color"]').first()).toHaveAttribute("content", "#ffe500");
    await expect(mobPage.locator('meta[name="robots"]').first()).toHaveAttribute("content", /noindex/);

    // Register primary SIM for None -> Issue Open (SSE Scanned + Cookie Auth) -> Completed -> Return Open -> Transfer Release/Receive
    const issueAssetId = await registerSim(opPage, suffixIssue);

    // 2. No open handover -> friendly message WITH asset ID shown
    await mobPage.goto(`/s/${encodeURIComponent(issueAssetId)}`);
    expect(mobPage.url()).toContain(`state=none`);
    await expect(mobPage.getByText(/No handover is open for this item/i)).toBeVisible();
    await expect(mobPage.getByText(issueAssetId)).toBeVisible();

    // 3. Issue open -> 6-digit code screen first, zero PII pre-code, 360px layout, numeric inputs, operator SSE "Scanned"
    await opPage.goto(`/handovers/issue/index.html?asset=${encodeURIComponent(issueAssetId)}`);
    const codeEl = opPage.locator('[aria-label="Handover code"]');
    await expect(codeEl).toBeVisible();
    const issueCode = (await codeEl.innerText()).trim();

    await mobPage.goto(`/s/${encodeURIComponent(issueAssetId)}`);
    // URL must contain zero secret tokens or code
    expect(mobPage.url()).not.toContain("t=");
    expect(mobPage.url()).not.toContain(issueCode);
    await expect(mobPage.getByRole("heading", { name: /Enter the 6-digit code/i })).toBeVisible();

    // Verify 360px mobile ergonomics: no horizontal overflow, numeric keyboard, fontSize >= 16px (prevents zoom)
    const layoutMetrics = await mobPage.evaluate(() => {
      const firstInput = document.querySelector(".arrival-code input") as HTMLInputElement | null;
      const fontSize = firstInput ? parseFloat(getComputedStyle(firstInput).fontSize) : 0;
      const inputMode = firstInput?.getAttribute("inputmode") || "";
      return {
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        fontSize,
        inputMode,
      };
    });
    expect(layoutMetrics.scrollWidth).toBeLessThanOrEqual(layoutMetrics.clientWidth);
    expect(layoutMetrics.fontSize).toBeGreaterThanOrEqual(16);
    expect(layoutMetrics.inputMode).toBe("numeric");

    // Pre-code privacy check: SIM number must NOT appear before entering code
    await expect(mobPage.getByText(`9898${suffixIssue}`)).toHaveCount(0);

    // Operator's open dialog must update via SSE to "Scanned and verifying"
    await expect(opPage.getByRole("heading", { name: "Scanned and verifying" })).toBeVisible();

    // Desktop context opening the same /s/ link renders the arrival code screen normally (not an error)
    const desktopEmpContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const desktopEmpPage = await desktopEmpContext.newPage();
    await desktopEmpPage.goto(`/s/${encodeURIComponent(issueAssetId)}`);
    await expect(desktopEmpPage.getByRole("heading", { name: /Enter the 6-digit code/i })).toBeVisible();
    await desktopEmpContext.close();

    // Employee verifies code -> cookie session navigation WITHOUT ?t= in URL
    for (let i = 0; i < 6; i++) {
      await mobPage.getByLabel(`Digit ${i + 1}`).fill(issueCode[i]);
    }
    await mobPage.getByRole("button", { name: "Verify code" }).click();
    await expect(mobPage.getByRole("heading", { name: /Check what you’re receiving/i })).toBeVisible();
    expect(mobPage.url()).not.toContain("t=");

    await mobPage.getByRole("button", { name: "Continue" }).click();
    await mobPage.getByLabel("Full name").fill(empName);
    await mobPage.getByLabel("Employee ID").fill(empCode);
    await mobPage.getByRole("button", { name: /Choose department/i }).click();
    await mobPage.getByRole("dialog").getByRole("button", { name: "B.Tech" }).click();

    // Check numeric keyboard on mobile number input
    await expect(mobPage.getByLabel("Your mobile number")).toHaveAttribute("inputmode", "numeric");
    await mobPage.getByLabel("Your mobile number").fill(empMobile);
    await mobPage.getByRole("button", { name: "Continue" }).click();
    await mobPage.getByText(/I received this item/i).click();
    await mobPage.getByRole("button", { name: "Submit" }).click();
    await expect(mobPage.getByText(/Waiting for approval/i)).toBeVisible();
    expect(mobPage.url()).not.toContain("t=");

    // 4. Already completed (FILLED / APPROVED) -> state=completed message page
    await opPage.getByRole("button", { name: "Approve" }).click();
    await expect(opPage.getByText(/Handover approved/i)).toBeVisible();

    await mobPage.goto(`/s/${encodeURIComponent(issueAssetId)}`);
    expect(mobPage.url()).toContain("state=completed");
    await expect(mobPage.getByText(/already received/i)).toBeVisible();

    // 5. Return open -> /employee-return-transfer?a=...&flow=return (starts on 6-digit code screen first!)
    await opPage.goto(`/handovers/return/index.html`);
    await opPage.getByPlaceholder(/Search a name or employee ID/i).fill(empName);
    await opPage.locator(".search-results button").filter({ hasText: empName }).first().click();
    await expect(opPage.getByRole("heading", { name: empName })).toBeVisible();
    await opPage
      .locator(".holding-row")
      .filter({ hasText: issueAssetId })
      .locator('input[type="checkbox"]')
      .check({ force: true });
    await opPage.getByRole("button", { name: /Open return QR/i }).click();
    await expect(opPage.locator('[aria-label="Return code"]')).toBeVisible();

    await mobPage.goto(`/s/${encodeURIComponent(issueAssetId)}`);
    expect(mobPage.url()).toContain("/employee-return-transfer/index.html");
    expect(mobPage.url()).toContain("flow=return");
    await expect(mobPage.getByRole("heading", { name: /Enter the 6-digit return code/i })).toBeVisible();
    await expect(opPage.getByRole("heading", { name: "Scanned and verifying" })).toBeVisible();

    // 6 & 7. Open Transfer -> Transfer Release first, then Transfer Receive
    await opPage.goto("/handovers/transfer/index.html");
    const transferRow = opPage.locator(".asset-list > div").filter({ hasText: issueAssetId }).first();
    await expect(transferRow).toBeVisible();
    await transferRow.locator("button.row-arrow").click();
    await expect(opPage.locator(".waiting-line strong")).toContainText("Code:");
    const releaseLine = await opPage.locator(".waiting-line strong").innerText();
    const releaseCode = releaseLine.match(/(\d{6})/)?.[1] || "";
    expect(releaseCode).toMatch(/^\d{6}$/);

    // Release pending scan -> release flow at 6-digit code screen first
    await mobPage.goto(`/s/${encodeURIComponent(issueAssetId)}`);
    expect(mobPage.url()).toContain("flow=transfer-release");
    await expect(mobPage.getByRole("heading", { name: /Enter the 6-digit release code/i })).toBeVisible();

    await mobPage.getByPlaceholder("123456").fill(releaseCode);
    await mobPage.getByRole("button", { name: "Verify code" }).click();
    await expect(mobPage.getByRole("button", { name: "Confirm release" })).toBeVisible();
    await mobPage.getByRole("button", { name: "Confirm release" }).click();
    await expect(mobPage.getByText(/Waiting for approval/i)).toBeVisible();

    // Receive pending scan -> arrival receive flow at 6-digit code screen first
    await mobPage.goto(`/s/${encodeURIComponent(issueAssetId)}`);
    expect(mobPage.url()).toContain("flow=transfer-receive");
    await expect(mobPage.getByRole("heading", { name: /Enter the 6-digit code/i })).toBeVisible();

    // 8. Locked state (3 wrong codes) -> ?state=locked
    const lockAssetId = await registerSim(opPage, suffixLock);
    await opPage.goto(`/handovers/issue/index.html?asset=${encodeURIComponent(lockAssetId)}`);
    await expect(opPage.locator('[aria-label="Handover code"]')).toBeVisible();
    const lockActualCode = (await opPage.locator('[aria-label="Handover code"]').innerText()).trim();
    const badCode = lockActualCode === "999999" ? "888888" : "999999";

    await mobPage.goto(`/s/${encodeURIComponent(lockAssetId)}`);
    for (let attempt = 0; attempt < 3; attempt++) {
      for (let i = 0; i < 6; i++) {
        await mobPage.getByLabel(`Digit ${i + 1}`).fill(badCode[i]);
      }
      await mobPage.getByRole("button", { name: "Verify code" }).click();
      if (attempt < 2) {
        await expect(mobPage.getByRole("alert")).toContainText(/(?:try|tries) left/i);
      }
    }
    await expect(mobPage.getByRole("heading", { name: /locked/i })).toBeVisible();

    await mobPage.goto(`/s/${encodeURIComponent(lockAssetId)}`);
    expect(mobPage.url()).toContain("state=locked");
    await expect(mobPage.getByRole("heading", { name: /locked/i })).toBeVisible();

    // 9. Expired state -> ?state=expired
    const expAssetId = await registerSim(opPage, suffixExp);
    await opPage.goto(`/handovers/issue/index.html?asset=${encodeURIComponent(expAssetId)}`);
    await expect(opPage.locator('[aria-label="Handover code"]')).toBeVisible();
    expireOpenHandoversInDb(expAssetId);

    await mobPage.goto(`/s/${encodeURIComponent(expAssetId)}`);
    expect(mobPage.url()).toContain("state=expired");
    await expect(mobPage.getByRole("heading", { name: /expired/i })).toBeVisible();

    await operatorContext.close();
    await mobileContext.close();
  });
});
