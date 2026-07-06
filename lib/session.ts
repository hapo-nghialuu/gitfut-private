import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// Session-only GitHub auth: the user's own token (OAuth or pasted PAT) lives in
// an encrypted httpOnly cookie and NOWHERE else — never Redis, never a database.
// That's the whole privacy model: closing the session (or the cookie expiring)
// is the revocation, and the server holds nothing to leak. The token is only
// ever used to scout the *matching* login's own card (checked at the call site
// in app/u/[username]/page.tsx).
//
// Sealing is AES-256-GCM via Node crypto — authenticated encryption, so a
// tampered or foreign cookie fails the auth tag and reads as "signed out".
// No extra dependency needed for a single cookie. Rotating SESSION_SECRET
// signs everyone out (sessions exist only inside cookies).

export interface Session {
  v: 1;
  token: string; // the user's GitHub token — never log it
  login: string; // GitHub login the token belongs to (verified via viewerLogin)
  iat: number; // unix seconds when the session was sealed
}

const SESSION_COOKIE = "gitfut_session";
const STATE_COOKIE = "gitfut_oauth_state";
const SESSION_MAX_AGE = 7 * 24 * 60 * 60; // 7 days — bounded by the cookie, not by us
const STATE_MAX_AGE = 10 * 60; // OAuth round-trip window
const IV_LENGTH = 12; // GCM-recommended nonce size
const TAG_LENGTH = 16;

// sha256 folds a secret of any length into a valid AES-256 key.
const keyFrom = (secret: string) => createHash("sha256").update(secret).digest();

export function sealSession(s: Session, secret = process.env.SESSION_SECRET): string {
  if (!secret) throw new Error("SESSION_SECRET is not set");
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(s), "utf8"), cipher.final()]);
  // base64url keeps the value cookie-safe (no ';', '=', or ',').
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}

// Any failure — missing secret, malformed value, wrong key, tampered tag,
// unexpected shape — reads as "signed out". Never throws.
export function openSession(sealed: string | null | undefined, secret = process.env.SESSION_SECRET): Session | null {
  if (!sealed || !secret) return null;
  try {
    const buf = Buffer.from(sealed, "base64url");
    if (buf.length <= IV_LENGTH + TAG_LENGTH) return null;
    const decipher = createDecipheriv("aes-256-gcm", keyFrom(secret), buf.subarray(0, IV_LENGTH));
    decipher.setAuthTag(buf.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH));
    const json = Buffer.concat([decipher.update(buf.subarray(IV_LENGTH + TAG_LENGTH)), decipher.final()]).toString(
      "utf8",
    );
    const s = JSON.parse(json) as Session;
    if (s?.v !== 1 || typeof s.token !== "string" || !s.token || typeof s.login !== "string" || !s.login) return null;
    return s;
  } catch {
    return null;
  }
}

// Cookies are built as raw Set-Cookie strings (not via next/headers) so the
// auth route handlers stay plain Request → Response functions, unit-testable
// without a Next server. `Secure` only in production — localhost is http.
const attrs = (maxAge: number) =>
  `Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;

export const sessionCookie = (s: Session) => `${SESSION_COOKIE}=${sealSession(s)}; ${attrs(SESSION_MAX_AGE)}`;
export const clearSessionCookie = () => `${SESSION_COOKIE}=; ${attrs(0)}`;
export const stateCookie = (state: string) => `${STATE_COOKIE}=${state}; ${attrs(STATE_MAX_AGE)}`;
export const clearStateCookie = () => `${STATE_COOKIE}=; ${attrs(0)}`;

function cookieValue(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq !== -1 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

export const sessionFromCookieHeader = (header: string | null): Session | null =>
  openSession(cookieValue(header, SESSION_COOKIE));

export const stateFromCookieHeader = (header: string | null): string | null => cookieValue(header, STATE_COOKIE);

// RSC-side reader for pages. next/headers is imported lazily so this module's
// pure crypto/cookie helpers stay importable from vitest without Next's
// request-context machinery.
export async function readSession(): Promise<Session | null> {
  const { cookies } = await import("next/headers");
  const jar = await cookies();
  return openSession(jar.get(SESSION_COOKIE)?.value ?? null);
}
