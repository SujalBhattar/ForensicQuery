import { expect, test } from "@playwright/test";

const baseURL = "http://127.0.0.1:3000";

test("protects the workspace and API routes from unauthenticated requests", async () => {
  // Use Node's native fetch so this security check cannot inherit Playwright's
  // configured httpCredentials from the authenticated browser fixture.
  const pageResponse = await fetch(baseURL + "/");
  expect(pageResponse.status).toBe(401);
  expect(pageResponse.headers.get("www-authenticate")).toContain("Basic");
  expect(pageResponse.headers.get("x-content-type-options")).toBe("nosniff");
  expect(pageResponse.headers.get("x-frame-options")).toBe("DENY");
  expect(pageResponse.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  expect(pageResponse.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");

  const apiResponse = await fetch(baseURL + "/api/answer", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question: "test", documents: [] })
  });
  expect(apiResponse.status).toBe(401);

  const form = new FormData();
  form.set("note", "unauthenticated upload attempt");
  const extractResponse = await fetch(baseURL + "/api/extract", {
    method: "POST",
    body: form
  });
  expect(extractResponse.status).toBe(401);
});

test("loads the fictional workspace and applies security headers", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.ok()).toBeTruthy();
  expect(response?.headers()["x-content-type-options"]).toBe("nosniff");
  expect(response?.headers()["x-frame-options"]).toBe("DENY");
  expect(response?.headers()["cache-control"]).toContain("no-store");
  const staticAsset = await page.locator('script[src*="/_next/static/"]').first().getAttribute("src");
  expect(staticAsset).toBeTruthy();
  if (!staticAsset) throw new Error("Expected a fingerprinted Next.js static script.");
  const staticAssetHeaders = await page.evaluate(async (src) => {
    const assetResponse = await fetch(src);
    return { status: assetResponse.status, cacheControl: assetResponse.headers.get("cache-control") ?? "" };
  }, staticAsset);
  expect(staticAssetHeaders.status).toBe(200);
  expect(staticAssetHeaders.cacheControl).toContain("immutable");
  await expect(page.getByRole("heading", { name: /The truth is in the evidence/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Northbridge Inquiry" })).toBeVisible();
  await page.getByRole("button", { name: "Show Evidence section" }).click();
  await expect(page.getByText("Evidence files", { exact: true })).toBeVisible();
  await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible({ timeout: 10_000 });
});

test("searches the demo corpus and displays source-linked evidence", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Analysis section" }).click();

  const question = page.getByPlaceholder("Ask a question across all case files...");
  await question.fill("What is documented about the east service entrance alert?");
  await page.getByRole("button", { name: /Search evidence/i }).click();

  await expect(page.getByText("Relevant evidence located")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Source 01/).first()).toBeVisible();
  await expect(page.getByText("Original source context", { exact: true })).toBeVisible();
});

test("uploads a text source and restores it after reload", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Evidence section" }).click();
  await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible({ timeout: 10_000 });

  const fileInput = page.locator('input[type="file"][accept=".pdf,.txt,.md,.csv"]').first();
  await fileInput.setInputFiles({
    name: "browser-e2e-note.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("The blue archive lantern was recorded in the north records room.")
  });

  await expect(page.getByText("browser-e2e-note.txt", { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("complementary").getByText("Added 1 file(s) successfully.", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Saved on this device", { exact: true })).toBeVisible({ timeout: 10_000 });

  await page.reload();
  await page.getByRole("button", { name: "Show Evidence section" }).click();
  await expect(page.getByText("browser-e2e-note.txt", { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("heading", { name: "Evidence library", exact: true })).toBeVisible();
});

test("abstains when the fictional record does not support a question", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Analysis section" }).click();

  await page.getByPlaceholder("Ask a question across all case files...")
    .fill("What was the serial number of the underwater telescope?");
  await page.getByRole("button", { name: /Search evidence/i }).click();

  await expect(page.getByText("Insufficient evidence")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("The record doesn't support a reliable answer yet.")).toBeVisible();
});

test("navigates between all five investigation workspaces", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /The truth is in the evidence/i })).toBeVisible();

  const sections = [
    { label: "Evidence", heading: "Evidence library" },
    { label: "Analysis", heading: "Analysis desk" },
    { label: "Timeline", heading: "Evidence timeline" },
    { label: "Review", heading: "Evidence review" },
    { label: "Overview", heading: /The truth is in the evidence/i }
  ] as const;

  for (const section of sections) {
    await page.getByRole("button", { name: `Show ${section.label} section` }).click();
    await expect(page.getByRole("heading", { name: section.heading }).first()).toBeVisible();
    await expect(page.locator(`main[data-active-section="${section.label.toLowerCase()}"]`)).toBeVisible();
  }
});

test("review workspace exposes signals, source register and original context", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Review section" }).click();

  await expect(page.getByRole("heading", { name: "Evidence review" })).toBeVisible();
  await expect(page.getByText("01 / Automated prompts", { exact: true })).toBeVisible();
  await expect(page.getByText("Explore the evidence register.")).toBeVisible();
  await expect(page.getByText("Original extracted context", { exact: true })).toBeVisible();
});
