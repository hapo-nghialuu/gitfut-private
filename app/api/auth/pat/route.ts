import { sessionCookie } from "@/lib/session";
import { viewerLogin } from "@/lib/github/viewer";

// PAT sign-in: the user pastes their own token, we verify it against GitHub
// (viewerLogin — the login comes from GitHub, never from the request) and seal
// the same session cookie the OAuth flow produces. The token is never echoed
// back, logged, or stored server-side.

export async function POST(req: Request) {
  if (!process.env.SESSION_SECRET) {
    return Response.json({ error: "Auth is not configured on this server." }, { status: 503 });
  }

  let token: unknown;
  try {
    ({ token } = (await req.json()) as { token?: unknown });
  } catch {
    return Response.json({ error: "Expected a JSON body with a token." }, { status: 400 });
  }
  if (typeof token !== "string" || !token.trim()) {
    return Response.json({ error: "Expected a JSON body with a token." }, { status: 400 });
  }

  const login = await viewerLogin(token.trim());
  if (!login) {
    return Response.json({ error: "GitHub rejected that token." }, { status: 401 });
  }

  return Response.json(
    { login },
    { headers: { "Set-Cookie": sessionCookie({ v: 1, token: token.trim(), login, iat: Math.floor(Date.now() / 1000) }) } },
  );
}
