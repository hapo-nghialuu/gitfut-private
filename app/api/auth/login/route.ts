import { stateCookie } from "@/lib/session";

// Kicks off the GitHub OAuth flow. The random `state` goes both to GitHub and
// into a short-lived cookie; the callback only accepts a code whose state
// matches the cookie (CSRF protection). Scope `read:user repo` is what lets
// the user's own scout see their private repos + contributions.

export async function GET(req: Request) {
  const clientId = process.env.GITHUB_OAUTH_CLIENT_ID;
  if (!clientId || !process.env.SESSION_SECRET) {
    return Response.redirect(new URL("/?auth=unconfigured", req.url), 302);
  }

  const state = crypto.randomUUID();
  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", clientId);
  authorize.searchParams.set("scope", "read:user repo");
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("redirect_uri", `${new URL(req.url).origin}/api/auth/callback`);

  return new Response(null, {
    status: 302,
    headers: { Location: authorize.toString(), "Set-Cookie": stateCookie(state) },
  });
}
