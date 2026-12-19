import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "./middleware";

function request(authorization?: string) {
  return new NextRequest("https://forensicquery.example/", {
    headers: authorization ? { authorization } : undefined
  });
}

function basic(username: string, password: string) {
  return `Basic ${btoa(`${username}:${password}`)}`;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("shared access gate", () => {
  it("allows local development when no access gate is configured", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("APP_ACCESS_USER", "");
    vi.stubEnv("APP_ACCESS_PASSWORD", "");

    const response = await middleware(request());
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("fails closed in production when access credentials are missing", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ACCESS_USER", "");
    vi.stubEnv("APP_ACCESS_PASSWORD", "");

    const response = await middleware(request());
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects a weak production password configuration", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ACCESS_USER", "demo");
    vi.stubEnv("APP_ACCESS_PASSWORD", "short");

    const response = await middleware(request());
    expect(response.status).toBe(503);
  });

  it("challenges unauthenticated production requests", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ACCESS_USER", "demo");
    vi.stubEnv("APP_ACCESS_PASSWORD", "a-long-test-password");

    const response = await middleware(request());
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("Basic");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("allows only the configured username and password", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ACCESS_USER", "demo");
    vi.stubEnv("APP_ACCESS_PASSWORD", "a-long-test-password");

    const rejected = await middleware(request(basic("demo", "wrong-password")));
    expect(rejected.status).toBe(401);

    const accepted = await middleware(request(basic("demo", "a-long-test-password")));
    expect(accepted.headers.get("x-middleware-next")).toBe("1");
  });

  it("rejects malformed authorization headers", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ACCESS_USER", "demo");
    vi.stubEnv("APP_ACCESS_PASSWORD", "a-long-test-password");

    const response = await middleware(request("Basic not-valid%%%"));
    expect(response.status).toBe(401);
  });
});
