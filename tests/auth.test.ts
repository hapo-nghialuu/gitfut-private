import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Exercises the auth route handlers as plain Request -> Response functions:
// PAT sign-in seals a real session cookie, the OAuth callback refuses any flow
// whose state doesn't match its cookie, and no path ever echoes the token.
vi.mock("server-only", () => ({}));

const viewerLogin = vi.fn<(token: string) => Promise<string | null>>();
vi.mock("@/lib/github/viewer", () => ({ viewerLogin: (t: string) => viewerLogin(t) }));

import { POST as patPost } from "@/app/api/auth/pat/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { GET as loginGet } from "@/app/api/auth/login/route";
import { GET as callbackGet } from "@/app/api/auth/callback/route";
import { openSession, stateFromCookieHeader } from "@/lib/session";

const SECRET = "test-secret";

const patRequest = (body: unknown) =>
  new Request("http://localhost/api/auth/pat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

// Set-Cookie can appear multiple times; getSetCookie() keeps them separate.
const setCookies = (res: Response) => res.headers.getSetCookie();
const sessionSetCookie = (res: Response) => setCookies(res).find((c) => c.startsWith("gitfut_session="));

beforeEach(() => {
  viewerLogin.mockReset();
  vi.stubEnv("SESSION_SECRET", SECRET);
  vi.stubEnv("GITHUB_OAUTH_CLIENT_ID", "client-id");
  vi.stubEnv("GITHUB_OAUTH_CLIENT_SECRET", "client-secret");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/auth/pat", () => {
  it("verifies the token with GitHub and seals it into the session cookie", async () => {
    viewerLogin.mockResolvedValueOnce("Torvalds");
    const res = await patPost(patRequest({ token: "  ghp_abc  " }));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ login: "Torvalds" });
    expect(viewerLogin).toHaveBeenCalledWith("ghp_abc"); // trimmed before use

    const cookie = sessionSetCookie(res)!;
    expect(cookie).toContain("HttpOnly");
    const sealed = cookie.split(";")[0].split("=")[1];
    expect(openSession(sealed)).toMatchObject({ v: 1, token: "ghp_abc", login: "Torvalds" });
    // The raw token must never appear in the response body or cookie verbatim.
    expect(cookie).not.toContain("ghp_abc");
  });

  it("rejects an invalid token with 401 and no cookie", async () => {
    viewerLogin.mockResolvedValueOnce(null);
    const res = await patPost(patRequest({ token: "ghp_bad" }));
    expect(res.status).toBe(401);
    expect(sessionSetCookie(res)).toBeUndefined();
  });

  it("rejects malformed bodies with 400 before touching GitHub", async () => {
    for (const body of [{}, { token: 42 }, { token: "   " }]) {
      const res = await patPost(patRequest(body));
      expect(res.status).toBe(400);
    }
    expect(viewerLogin).not.toHaveBeenCalled();
  });

  it("responds 503 when auth is not configured", async () => {
    vi.stubEnv("SESSION_SECRET", "");
    const res = await patPost(patRequest({ token: "ghp_abc" }));
    expect(res.status).toBe(503);
  });
});

describe("GET /api/auth/login", () => {
  it("redirects to GitHub authorize with a state that matches the state cookie", async () => {
    const res = await loginGet(new Request("http://localhost/api/auth/login"));
    expect(res.status).toBe(302);

    const location = new URL(res.headers.get("location")!);
    expect(location.origin).toBe("https://github.com");
    expect(location.searchParams.get("client_id")).toBe("client-id");
    expect(location.searchParams.get("scope")).toBe("read:user repo");
    expect(location.searchParams.get("redirect_uri")).toBe("http://localhost/api/auth/callback");

    const state = location.searchParams.get("state")!;
    const cookieState = stateFromCookieHeader(setCookies(res)[0]);
    expect(state).toBeTruthy();
    expect(cookieState).toBe(state);
  });

  it("bails out to /?auth=unconfigured without OAuth env", async () => {
    vi.stubEnv("GITHUB_OAUTH_CLIENT_ID", "");
    const res = await loginGet(new Request("http://localhost/api/auth/login"));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("auth=unconfigured");
  });
});

describe("GET /api/auth/callback", () => {
  const callback = (query: string, cookie?: string) =>
    callbackGet(
      new Request(`http://localhost/api/auth/callback${query}`, {
        headers: cookie ? { cookie } : undefined,
      }),
    );

  it("refuses a state that doesn't match the cookie — no session is set", async () => {
    const res = await callback("?code=abc&state=evil", "gitfut_oauth_state=good");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("auth=state");
    expect(sessionSetCookie(res)).toBeUndefined();
  });

  it("refuses a missing state cookie (cold callback)", async () => {
    const res = await callback("?code=abc&state=xyz");
    expect(res.headers.get("location")).toContain("auth=state");
    expect(sessionSetCookie(res)).toBeUndefined();
  });

  it("exchanges the code, verifies the token, and lands on the user's card", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ access_token: "gho_fromOauth" })),
    );
    viewerLogin.mockResolvedValueOnce("Torvalds");

    const res = await callback("?code=abc&state=xyz", "gitfut_oauth_state=xyz");
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/torvalds");

    const sealed = sessionSetCookie(res)!.split(";")[0].split("=")[1];
    expect(openSession(sealed)).toMatchObject({ token: "gho_fromOauth", login: "Torvalds" });
    // The one-shot state cookie is cleared alongside.
    expect(setCookies(res).some((c) => c.startsWith("gitfut_oauth_state=;"))).toBe(true);
  });

  it("fails closed when the exchange yields no token", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ error: "bad_verification_code" })),
    );
    const res = await callback("?code=abc&state=xyz", "gitfut_oauth_state=xyz");
    expect(res.headers.get("location")).toContain("auth=failed");
    expect(sessionSetCookie(res)).toBeUndefined();
  });
});

describe("POST /api/auth/logout", () => {
  it("clears the session cookie", async () => {
    const res = await logoutPost();
    expect(res.status).toBe(200);
    const cookie = sessionSetCookie(res)!;
    expect(cookie).toContain("Max-Age=0");
  });
});
