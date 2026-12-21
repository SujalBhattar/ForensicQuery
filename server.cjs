const { createHash, timingSafeEqual } = require("node:crypto");
const { createServer } = require("node:http");
const next = require("next");
const { createAuthFailureLimiter, createFixedWindowLimiter, API_WINDOW_MS, getClientIp } = require("./server-security.cjs");

const hostname = process.env.BIND_HOST || "0.0.0.0";
const port = Number.parseInt(process.env.PORT || "3000", 10);
const username = process.env.APP_ACCESS_USER || "";
const password = process.env.APP_ACCESS_PASSWORD || "";
const maxCredentialLength = 256;
const publicAccess = process.env.PUBLIC_ACCESS === "true";
const authFailures = createAuthFailureLimiter();
const apiRequestWindows = {
  "/api/extract": createFixedWindowLimiter({ limit: 10, windowMs: API_WINDOW_MS }),
  "/api/answer": createFixedWindowLimiter({ limit: 30, windowMs: API_WINDOW_MS })
};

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
  if (!publicAccess && (!username || username.length > maxCredentialLength || password.length < 16 || password.length > maxCredentialLength)) {
    throw new Error("Set APP_ACCESS_USER and a 16-256 character APP_ACCESS_PASSWORD before starting the production server.");
  }

  const trustedProxyHopsValue = process.env.TRUSTED_PROXY_HOPS || "1";
  const trustedProxyHops = Number(trustedProxyHopsValue);
  if (!/^(?:[1-9]|10)$/.test(trustedProxyHopsValue) || !Number.isSafeInteger(trustedProxyHops) || trustedProxyHops > 10) {
    throw new Error("TRUSTED_PROXY_HOPS must be an integer from 1 to 10.");
  }

  const app = next({ dev: false, hostname, port });
  await app.prepare();
  const handle = app.getRequestHandler();

  const server = createServer((request, response) => {
    const requestPath = new URL(request.url, "http://localhost").pathname;
    // Next.js serves fingerprinted assets with immutable caching headers.
    // Keep no-store for HTML and API responses, but let static assets cache.
    if (!requestPath.startsWith("/_next/static/")) {
      response.setHeader("Cache-Control", "no-store");
    }
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    response.setHeader("Content-Security-Policy", "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; worker-src 'self' blob: https://cdn.jsdelivr.net; connect-src 'self' https://generativelanguage.googleapis.com https://cdn.jsdelivr.net https://tessdata.projectnaptha.com");
    const trustProxy = process.env.TRUST_PROXY === "true";
    if (trustProxy && request.headers["x-forwarded-proto"] === "https") {
      response.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    const clientIp = getClientIp(request, trustProxy, trustedProxyHops);

    const authState = authFailures.check(clientIp);
    if (!publicAccess && !authState.allowed) {
      response.writeHead(429, {
        "Retry-After": String(authState.retryAfterSeconds),
        "Content-Type": "text/plain; charset=utf-8"
      });
      response.end("Too many failed authentication attempts. Try again later.");
      return;
    }
    if (!publicAccess && !authorized(request)) {
      authFailures.consume(clientIp);
      response.writeHead(401, { "WWW-Authenticate": 'Basic realm="ForensicQuery", charset="UTF-8"', "Content-Type": "text/plain; charset=utf-8" });
      response.end("Authentication required.");
      return;
    }
    authFailures.reset(clientIp);

    const limiter = apiRequestWindows[requestPath];
    if (limiter) {
      const rateState = limiter.consume(clientIp);
      if (!rateState.allowed) {
        response.writeHead(429, {
          "Retry-After": String(rateState.retryAfterSeconds),
          "Content-Type": "text/plain; charset=utf-8"
        });
        response.end("Too many requests. Please retry shortly.");
        return;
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
  server.requestTimeout = 30_000;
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
