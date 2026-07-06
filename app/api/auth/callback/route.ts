import { clearStateCookie, sessionCookie, stateFromCookieHeader } from "@/lib/session";
import { viewerLogin } from "@/lib/github/viewer";

// OAuth callback: verify state against the cookie, exchange the code for a
// token, resolve the token's own login, seal the session cookie, and land the
// user on their card page. Every failure path clears the state cookie and
// redirects home with an ?auth= hint — no session is ever set from an
// unverified flow, and the token is never logged or echoed.

const EXCHANGE_TIMEOUT_MS = 8_000;

function redirect(origin: string, path: string, extraCookies: string[] = []): Response {
  const headers = new Headers({ Location: new URL(path, origin).toString() });
  headers.append("Set-Cookie", clearStateCookie());
  for (const c of extraCookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers });
}

async function exchangeCode(code: string, clientId: string, clientSecret: string): Promise<string | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), EXCHANGE_TIMEOUT_MS);
  try {
    const res = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { access_token?: string };
    return body.access_token ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const clientId = process.env.GITHUB_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret || !process.env.SESSION_SECRET) {
    return redirect(url.origin, "/?auth=unconfigured");
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const expected = stateFromCookieHeader(req.headers.get("cookie"));
  if (!code || !state || !expected || state !== expected) {
    return redirect(url.origin, "/?auth=state");
  }

  const token = await exchangeCode(code, clientId, clientSecret);
  const login = token ? await viewerLogin(token) : null;
  if (!token || !login) return redirect(url.origin, "/?auth=failed");

  return redirect(url.origin, `/${login.toLowerCase()}`, [
    sessionCookie({ v: 1, token, login, iat: Math.floor(Date.now() / 1000) }),
  ]);
}
