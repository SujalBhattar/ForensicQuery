import { describe, expect, it } from "vitest";
import nextConfig from "./next.config";

describe("application security headers", () => {
  it("applies browser security headers to every route", async () => {
    const rules = await nextConfig.headers?.();
    const applicationRule = rules?.find((rule) => rule.source === "/:path*");

    expect(applicationRule).toBeDefined();
    const headers = new Map(applicationRule?.headers.map(({ key, value }) => [key.toLowerCase(), value]));

    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("content-security-policy")).toContain("object-src 'none'");
    expect(headers.get("content-security-policy")).toContain("worker-src 'self' blob: https://cdn.jsdelivr.net");
    expect(headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(headers.get("permissions-policy")).toBe("camera=(), microphone=(), geolocation=()");
  });
});
