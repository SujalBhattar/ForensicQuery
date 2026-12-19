import { expect, request as playwrightRequest, test } from "@playwright/test";

test("protects the workspace and API routes from unauthenticated requests", async () => {
  const anonymous = await playwrightRequest.newContext({ baseURL: "http://127.0.0.1:3000" });
  try {
    const pageResponse = await anonymous.get("/");
    expect(pageResponse.status()).toBe(401);
    expect(pageResponse.headers()["www-authenticate"]).toContain("Basic");

    const apiResponse = await anonymous.post("/api/answer", {
      headers: { "content-type": "application/json" },
      data: { question: "test", documents: [] }
    });
    expect(apiResponse.status()).toBe(401);

    const extractResponse = await anonymous.post("/api/extract", {
      multipart: { note: "unauthenticated upload attempt" }
    });
    expect(extractResponse.status()).toBe(401);
  } finally {
    await anonymous.dispose();
  }
});

test("loads the fictional workspace and applies security headers", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.ok()).toBeTruthy();
  expect(response?.headers()["x-content-type-options"]).toBe("nosniff");
  expect(response?.headers()["x-frame-options"]).toBe("DENY");
  await expect(page.getByRole("heading", { name: /The truth is in the evidence/i })).toBeVisible();
  await expect(page.getByText("Northbridge Inquiry")).toBeVisible();
  await expect(page.getByText("Evidence files", { exact: true })).toBeVisible();
  await expect(page.getByText("Saved on this device")).toBeVisible({ timeout: 10_000 });
});

test("searches the demo corpus and displays source-linked evidence", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Saved on this device")).toBeVisible({ timeout: 10_000 });

  const question = page.getByPlaceholder("Ask a question across all case files...");
  await question.fill("What is documented about the east service entrance alert?");
  await page.getByRole("button", { name: /Search evidence/i }).click();

  await expect(page.getByText("Relevant evidence located")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Source 01/).first()).toBeVisible();
  await expect(page.getByText("Original source context")).toBeVisible();
});

test("uploads a text source and restores it after reload", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Saved on this device")).toBeVisible({ timeout: 10_000 });

  const fileInput = page.locator('input[type="file"][accept=".pdf,.txt,.md,.csv"]');
  await fileInput.setInputFiles({
    name: "browser-e2e-note.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("The blue archive lantern was recorded in the north records room.")
  });

  await expect(page.getByText("browser-e2e-note.txt")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/Added 1 file\(s\) successfully/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Saved on this device")).toBeVisible({ timeout: 10_000 });

  await page.reload();
  await expect(page.getByText("browser-e2e-note.txt")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Evidence workspace")).toBeVisible();
});

test("abstains when the fictional record does not support a question", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Saved on this device")).toBeVisible({ timeout: 10_000 });

  await page.getByPlaceholder("Ask a question across all case files...")
    .fill("What was the serial number of the underwater telescope?");
  await page.getByRole("button", { name: /Search evidence/i }).click();

  await expect(page.getByText("Insufficient evidence")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("The record doesn't support a reliable answer yet.")).toBeVisible();
});
