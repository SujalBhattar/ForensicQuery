const { createHash, timingSafeEqual } = require("node:crypto");
const { createServer } = require("node:http");
const next = require("next");

const hostname = process.env.BIND_HOST || "0.0.0.0";
const port = Number.parseInt(process.env.PORT || "3000", 10);
const username = process.env.APP_ACCESS_USER || "";
const password = process.env.APP_ACCESS_PASSWORD || "";
const maxCredentialLength = 256;
const authFailures = new Map();
const apiRequestWindows = new Map();
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const MAX_AUTH_FAILURES = 10;

function credentialDigest(value) {
  return createHash("sha256").update(value, "utf8").digest();
}

function authorized(request) {
  const header = request.headers.authorization || "";
  const match = /^Basic\s+([A-Za-z0-9+/]+={0,2})$/i.exec(header);
  if (!match) return false;
  try {
    const decoded = Buffer.from(match[1], "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    if (separator < 1) return false;
    const suppliedUser = decoded.slice(0, separator);
    const suppliedPassword = decoded.slice(separator + 1);
    if (suppliedUser.length > maxCredentialLength || suppliedPassword.length > maxCredentialLength) return false;
    return timingSafeEqual(credentialDigest(suppliedUser), credentialDigest(username)) &&
      timingSafeEqual(credentialDigest(suppliedPassword), credentialDigest(password));
  } catch {
    return false;
  }
}

async function main() {
  if (!username || username.length > maxCredentialLength || password.length < 16 || password.length > maxCredentialLength) {
    throw new Error("Set APP_ACCESS_USER and a 16-256 character APP_ACCESS_PASSWORD before starting the production server.");
  }

  const app = next({ dev: false, hostname, port });
  await app.prepare();
  const handle = app.getRequestHandler();

  const server = createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const trustProxy = process.env.TRUST_PROXY === "true";
    if (trustProxy && request.headers["x-forwarded-proto"] === "https") {
      response.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    const forwardedFor = request.headers["x-forwarded-for"];
    const clientIp = trustProxy && typeof forwardedFor === "string" && forwardedFor.trim()
      ? forwardedFor.split(",")[0].trim()
      : request.socket.remoteAddress || "unknown";
    const now = Date.now();
    let failure = authFailures.get(clientIp);
    if (failure && now - failure.startedAt >= AUTH_WINDOW_MS) {
      authFailures.delete(clientIp);
      failure = undefined;
    }
    if (failure && failure.count >= MAX_AUTH_FAILURES) {
      response.writeHead(429, { "Retry-After": String(Math.ceil((AUTH_WINDOW_MS - (now - failure.startedAt)) / 1000)), "Content-Type": "text/plain; charset=utf-8" });
      response.end("Too many failed authentication attempts. Try again later.");
      return;
    }
    if (!authorized(request)) {
      if (authFailures.size >= 1000 && !authFailures.has(clientIp)) {
        for (const [ip, entry] of authFailures) {
          if (now - entry.startedAt >= AUTH_WINDOW_MS) authFailures.delete(ip);
        }
        if (authFailures.size >= 1000) authFailures.delete(authFailures.keys().next().value);
      }
      const current = authFailures.get(clientIp);
      authFailures.set(clientIp, current
        ? { startedAt: current.startedAt, count: current.count + 1 }
        : { startedAt: now, count: 1 });
      response.writeHead(401, { "WWW-Authenticate": 'Basic realm="ForensicQuery", charset="UTF-8"', "Content-Type": "text/plain; charset=utf-8" });
      response.end("Authentication required.");
      return;
    }
    authFailures.delete(clientIp);

    const requestPath = new URL(request.url, "http://localhost").pathname;
    const rateRule = requestPath === "/api/extract"
      ? { limit: 10, windowMs: 60_000 }
      : requestPath === "/api/answer"
        ? { limit: 30, windowMs: 60_000 }
        : null;
    if (rateRule) {
      const rateKey = `${clientIp}:${requestPath}`;
      let window = apiRequestWindows.get(rateKey);
      if (!window || now - window.startedAt >= rateRule.windowMs) {
        window = { startedAt: now, count: 0 };
      }
      if (window.count >= rateRule.limit) {
        response.writeHead(429, {
          "Retry-After": String(Math.ceil((rateRule.windowMs - (now - window.startedAt)) / 1000)),
          "Content-Type": "text/plain; charset=utf-8"
        });
        response.end("Too many requests. Please retry shortly.");
        return;
      }
      window.count += 1;
      apiRequestWindows.set(rateKey, window);
      if (apiRequestWindows.size > 1000) {
        for (const [key, entry] of apiRequestWindows) {
          if (now - entry.startedAt >= 60_000) apiRequestWindows.delete(key);
        }
        if (apiRequestWindows.size > 1000) apiRequestWindows.delete(apiRequestWindows.keys().next().value);
      }
    }

    void handle(request, response).catch((error) => {
      console.error("Request handling failed", error);
      if (!response.headersSent) response.writeHead(500);
      response.end("Internal server error.");
    });
  });

  // Bound slow or oversized HTTP request handling at the Node server layer.
  // Keep requestTimeout comfortably above the PDF extraction deadline.
  server.headersTimeout = 15_000;
  server.requestTimeout = 120_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 100;
  server.maxRequestsPerSocket = 1_000;

  server.listen(port, hostname, () => {
    console.log("ForensicQuery listening on " + hostname + ":" + port + " (place behind an HTTPS reverse proxy for deployment).");
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
