import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Pins the session cookie's crypto + parsing: AES-256-GCM roundtrip, tamper
// rejection, and the Set-Cookie attributes that make the token httpOnly and
// session-scoped. Pure Node crypto — no Next request context needed.
vi.mock("server-only", () => ({}));

import {
  sealSession,
  openSession,
  sessionCookie,
  clearSessionCookie,
  stateCookie,
  clearStateCookie,
  sessionFromCookieHeader,
  stateFromCookieHeader,
  type Session,
} from "@/lib/session";

const SECRET = "test-secret-please-rotate";
const session: Session = { v: 1, token: "gho_userToken123", login: "torvalds", iat: 1_750_000_000 };

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("seal/open roundtrip", () => {
  it("opens what it sealed", () => {
    expect(openSession(sealSession(session))).toEqual(session);
  });

  it("produces cookie-safe values (base64url, no separators)", () => {
    const sealed = sealSession(session);
    expect(sealed).not.toMatch(/[;=,\s]/);
  });

  it("rejects a tampered value (GCM auth tag)", () => {
    const sealed = sealSession(session);
    // Flip one character somewhere inside the ciphertext.
    const i = sealed.length - 2;
    const flipped = sealed.slice(0, i) + (sealed[i] === "A" ? "B" : "A") + sealed.slice(i + 1);
    expect(openSession(flipped)).toBeNull();
  });

  it("rejects a value sealed under a different secret", () => {
    const foreign = sealSession(session, "some-other-secret");
    expect(openSession(foreign, SECRET)).toBeNull();
  });

  it("reads as signed out when the secret is missing", () => {
    const sealed = sealSession(session);
    vi.stubEnv("SESSION_SECRET", "");
    expect(openSession(sealed)).toBeNull();
  });

  it("throws on seal without a secret (routes must not silently mint sessions)", () => {
    vi.stubEnv("SESSION_SECRET", "");
    expect(() => sealSession(session)).toThrow();
  });

  it("rejects garbage, empty, and structurally wrong payloads", () => {
    expect(openSession(null)).toBeNull();
    expect(openSession("")).toBeNull();
    expect(openSession("not-base64url-!!")).toBeNull();
    // Correctly sealed, but not a v1 session shape.
    const wrongShape = sealSession({ v: 2 } as unknown as Session);
    expect(openSession(wrongShape)).toBeNull();
  });
});

describe("cookie strings", () => {
  it("session cookie is httpOnly, lax, path-wide", () => {
    const c = sessionCookie(session);
    expect(c).toMatch(/^gitfut_session=/);
    expect(c).toContain("HttpOnly");
    expect(c).toContain("SameSite=Lax");
    expect(c).toContain("Path=/");
    expect(c).toMatch(/Max-Age=\d{4,}/);
  });

  it("clear cookies expire immediately", () => {
    expect(clearSessionCookie()).toContain("Max-Age=0");
    expect(clearStateCookie()).toContain("Max-Age=0");
  });

  it("state cookie is short-lived", () => {
    const c = stateCookie("abc-123");
    expect(c).toMatch(/^gitfut_oauth_state=abc-123;/);
    expect(c).toContain("Max-Age=600");
    expect(c).toContain("HttpOnly");
  });
});

describe("cookie header parsing", () => {
  it("finds the session among other cookies", () => {
    const sealed = sealSession(session);
    const header = `foo=bar; gitfut_session=${sealed}; theme=dark`;
    expect(sessionFromCookieHeader(header)).toEqual(session);
  });

  it("returns null for a missing header, missing cookie, or corrupt value", () => {
    expect(sessionFromCookieHeader(null)).toBeNull();
    expect(sessionFromCookieHeader("foo=bar")).toBeNull();
    expect(sessionFromCookieHeader("gitfut_session=broken")).toBeNull();
  });

  it("reads the oauth state cookie", () => {
    expect(stateFromCookieHeader("gitfut_oauth_state=xyz; a=b")).toBe("xyz");
    expect(stateFromCookieHeader("a=b")).toBeNull();
  });
});
