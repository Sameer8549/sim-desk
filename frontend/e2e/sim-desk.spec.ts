import { expect, test } from "@playwright/test";

const OPERATOR_EMAIL = process.env.E2E_OPERATOR_EMAIL || "e2e.operator@hkbk.edu.in";
const OPERATOR_PASSWORD =
  process.env.E2E_OPERATOR_PASSWORD || ["e2e", "operator", "pass", "2026"].join("-");

test.describe("SIM Desk dual-context operator and employee flows", () => {
  test("operator & employee run register -> issue (SSE) -> return (SSE) -> bill compare & reports", async ({
    browser,
  }) => {
    const suffix = String(Date.now()).slice(-6);
    const simNumber = `9998${suffix}`;
    const simIccid = `8991101234567${suffix}`;
    const empName = `Kiran Rao ${suffix}`;
    const empCode = `HKBK-E2E-${suffix}`;
    const empMobile = `9880${suffix}`;

    const operatorContext = await browser.newContext();
    const employeeContext = await browser.newContext();

    const opPage = await operatorContext.newPage();
    const empPage = await employeeContext.newPage();

    // 1. Operator must sign in (no role selector anywhere)
    await opPage.goto("/home/index.html");
    await expect(opPage.getByRole("heading", { name: "Operator sign-in" })).toBeVisible();
    await expect(opPage.getByText(/role/i)).toHaveCount(0);

    await opPage.getByLabel("Email").fill(OPERATOR_EMAIL);
    await opPage.getByLabel("Password").fill(OPERATOR_PASSWORD);
    await opPage.getByRole("button", { name: "Sign in" }).click();
    await expect(opPage.getByRole("heading", { name: "Today at the SIM desk" })).toBeVisible();

    // Verify dev-only sample buttons are hidden outside VITE_ENABLE_DEV_DATA_TOOLS
    await expect(opPage.getByRole("button", { name: "Load sample data" })).toHaveCount(0);
    await expect(opPage.getByRole("button", { name: "Start with empty data" })).toHaveCount(0);

    // 2. Register a new SIM
    await opPage.goto("/inventory/register/index.html");
    await opPage.getByRole("button", { name: /Register new SIM/i }).click();
    await opPage.getByLabel(/SIM or mobile number/i).fill(simNumber);
    await opPage.getByLabel(/ICCID/i).fill(simIccid);
    await opPage.getByLabel(/Operator/i).selectOption("Airtel");
    await opPage.getByLabel(/Plan name/i).fill("Campus 399");
    await opPage.getByLabel(/Recurring charge/i).fill("399");
    await opPage.getByRole("button", { name: /Save and create QR/i }).click();

    await expect(opPage.getByRole("heading", { name: "SIM registered" })).toBeVisible();
    const assetId = (await opPage.locator(".inventory-id").innerText()).trim();
    expect(assetId).toMatch(/^SIM-\d+$/);

    // 3. Operator opens Issue handover
    await opPage.goto(`/handovers/issue/index.html?asset=${encodeURIComponent(assetId)}`);
    const codeLocator = opPage.locator('[aria-label="Handover code"]');
    await expect(codeLocator).toBeVisible();
    const handoverCode = (await codeLocator.innerText()).trim();
    expect(handoverCode).toMatch(/^\d{6}$/);

    // 4. Employee context (unauthenticated!) opens arrival link, tests wrong code once, then verifies
    await empPage.goto(`/employee-arrival/index.html?a=${encodeURIComponent(assetId)}`);
    await expect(empPage.getByRole("heading", { name: /Enter the 6-digit code/i })).toBeVisible();

    const wrongCode = handoverCode === "000000" ? "111111" : "000000";
    for (let i = 0; i < 6; i++) {
      await empPage.getByLabel(`Digit ${i + 1}`).fill(wrongCode[i]);
    }
    await empPage.getByRole("button", { name: "Verify code" }).click();
    await expect(empPage.getByRole("alert")).toContainText("tries left");

    for (let i = 0; i < 6; i++) {
      await empPage.getByLabel(`Digit ${i + 1}`).fill(handoverCode[i]);
    }
    await empPage.getByRole("button", { name: "Verify code" }).click();

    // Employee arrives at receive form without login
    await expect(empPage.getByRole("heading", { name: /Check what you’re receiving/i })).toBeVisible();
    await empPage.getByRole("button", { name: "Continue" }).click();

    await empPage.getByLabel("Full name").fill(empName);
    await empPage.getByLabel("Employee ID").fill(empCode);
    await empPage.getByRole("button", { name: /Choose department/i }).click();
    await empPage.getByRole("dialog").getByRole("button", { name: "B.Tech" }).click();
    await empPage.getByLabel("Your mobile number").fill(empMobile);
    await empPage.getByRole("button", { name: "Continue" }).click();

    await empPage.getByText(/I received this item/i).click();
    await empPage.getByRole("button", { name: "Submit" }).click();

    await expect(empPage.getByText(/Waiting for approval/i)).toBeVisible();

    // 5. Operator sees employee submission via live SSE and approves
    await expect(opPage.getByText("Form filled and verified")).toBeVisible();
    await expect(opPage.locator(".handover-dialog").getByText(empName)).toBeVisible();
    await opPage.getByRole("button", { name: "Approve" }).click();
    await expect(opPage.getByText(/Handover approved/i)).toBeVisible();

    // Employee context receives live SSE approval without refreshing!
    await expect(empPage.getByRole("heading", { name: new RegExp(`You now hold ${assetId}`, "i") })).toBeVisible();

    // 6. Multi-step Return flow via SSE across both contexts
    await opPage.goto("/handovers/return/index.html");
    await opPage.getByPlaceholder(/Search a name or employee ID/i).fill(empName);
    await opPage.locator(".search-results button").filter({ hasText: empName }).first().click();
    await expect(opPage.getByRole("heading", { name: empName })).toBeVisible();

    const rowCheckbox = opPage.locator(".holding-row").filter({ hasText: assetId }).locator('input[type="checkbox"]');
    await rowCheckbox.check({ force: true });
    await opPage.getByRole("button", { name: /Open return QR/i }).click();

    const returnCodeLocator = opPage.locator('[aria-label="Return code"]');
    await expect(returnCodeLocator).toBeVisible();
    const returnCode = (await returnCodeLocator.innerText()).trim();
    expect(returnCode).toMatch(/^\d{6}$/);

    // Grab the return batch URL encoded inside the rendered QR dialog to simulate scanning on phone
    const qrTarget = await opPage.locator(".return-dialog [data-qr-text]").getAttribute("data-qr-text");
    expect(qrTarget).toContain("/employee-return-transfer/index.html");

    await empPage.goto(qrTarget!);
    await empPage.getByPlaceholder("123456").fill(returnCode);
    await empPage.getByRole("button", { name: "Verify code" }).click();
    await expect(empPage.getByRole("heading", { name: /Return 1 item/i })).toBeVisible();
    await empPage.getByRole("button", { name: "Confirm return" }).click();
    await expect(empPage.getByRole("heading", { name: /Waiting for the desk/i })).toBeVisible();

    // Operator receives SSE confirmation and approves return
    await expect(opPage.getByText("Employee confirmed the return")).toBeVisible();
    await opPage.getByRole("button", { name: "Approve return" }).click();
    await expect(opPage.getByText(/Return approved/i)).toBeVisible();

    // Employee sees live SSE completion
    await expect(empPage.getByRole("heading", { name: /item is returned/i })).toBeVisible();

    // 7. Bill upload, compare, verify + Analytics & Downloads
    await opPage.goto("/bills/index.html");
    const month = await opPage.locator('input[type="month"]').inputValue();
    const csvContent = [
      "Mobile Number,Plan,Amount incl. tax,GST",
      `${simNumber},Campus 399,399.00,18%`,
      `7777700001,Unknown Plan,299.00,18%`,
    ].join("\n");

    await opPage.locator('input[type="file"]').setInputFiles({
      name: `e2e-bill-${month}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(csvContent, "utf8"),
    });

    await expect(opPage.getByText(`e2e-bill-${month}.csv`)).toBeVisible();
    await opPage.getByRole("button", { name: /Compare with inventory/i }).click();

    await expect(opPage.getByRole("heading", { name: "Results" })).toBeVisible();
    await expect(opPage.locator(".caution-banner")).toContainText("No usage data does not mean a SIM is inactive.");
    await expect(opPage.locator(".result-row").first()).toBeVisible();
    await expect(opPage.locator(".result-row").first()).toContainText("Unexpected charge");
    await opPage.getByRole("button", { name: "Review" }).first().click();
    await expect(opPage.locator(".review-drawer")).toBeVisible();
    await opPage.locator(".review-drawer").getByRole("button", { name: "Mark verified" }).click();
    await expect(opPage.getByRole("button", { name: "Verified", exact: true }).first()).toBeVisible();
    await opPage.getByRole("button", { name: /^Unmatched/i }).click();
    await expect(opPage.locator(".result-row").first()).toContainText("Not in inventory");

    // Check Analytics reads live data
    await opPage.goto("/reports/analytics/index.html");
    await expect(opPage.getByText("Monthly spend")).toBeVisible();

    // Check Downloads can trigger a real CSV report download
    await opPage.goto("/reports/downloads/index.html");
    await opPage.getByRole("button", { name: "CSV" }).click();
    const downloadPromise = opPage.waitForEvent("download");
    await opPage.getByRole("button", { name: "Download" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.csv$/);

    await operatorContext.close();
    await employeeContext.close();
  });
});
