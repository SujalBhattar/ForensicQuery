import { NextResponse, type NextRequest } from "next/server";

const MIN_PASSWORD_LENGTH = 16;
const MAX_CREDENTIAL_LENGTH = 256;

function unauthorized() {
  return new Response("Authentication required.", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="ForensicQuery", charset="UTF-8"',
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function unavailable() {
  return new Response("Application access is not configured. Set APP_ACCESS_USER and APP_ACCESS_PASSWORD.", {
    status: 503,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function validConfiguration(username: string, password: string): boolean {
  return username.length > 0 &&
    username.length <= MAX_CREDENTIAL_LENGTH &&
    password.length >= MIN_PASSWORD_LENGTH &&
    password.length <= MAX_CREDENTIAL_LENGTH;
}

async function constantTimeEqual(left: string, right: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [leftDigest, rightDigest] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(left)),
    crypto.subtle.digest("SHA-256", encoder.encode(right))
  ]);
  const a = new Uint8Array(leftDigest);
  const b = new Uint8Array(rightDigest);
  let difference = a.length ^ b.length;
  for (let index = 0; index < a.length; index++) difference |= a[index] ^ b[index];
  return difference === 0;
}

async function hasValidCredentials(request: NextRequest, expectedUser: string, expectedPassword: string) {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Basic\s+([A-Za-z0-9+/]+={0,2})$/i.exec(header);
  if (!match) return false;

  try {
    const binary = atob(match[1]);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const decoded = new TextDecoder().decode(bytes);
    const separator = decoded.indexOf(":");
    if (separator < 1) return false;

    const username = decoded.slice(0, separator);
    const password = decoded.slice(separator + 1);
    const [userMatches, passwordMatches] = await Promise.all([
      constantTimeEqual(username, expectedUser),
      constantTimeEqual(password, expectedPassword)
    ]);
    return userMatches && passwordMatches;
  } catch {
    return false;
  }
}

/**
 * A single shared-password gate for private demos and controlled previews.
 * It is not a per-user identity system or a substitute for platform access
 * controls. Production fails closed unless strong credentials are configured.
 */
export async function middleware(request: NextRequest) {
  if (process.env.PUBLIC_ACCESS === "true") return NextResponse.next();

  const username = process.env.APP_ACCESS_USER ?? "";
  const password = process.env.APP_ACCESS_PASSWORD ?? "";
  const configured = validConfiguration(username, password);

  if (!configured && process.env.NODE_ENV === "development" && !username && !password) {
    return NextResponse.next();
  }
  if (!configured) return unavailable();

  if (await hasValidCredentials(request, username, password)) {
    return NextResponse.next();
  }
  return unauthorized();
}


export const config = {
  matcher: ["/", "/api/:path*"]
};
