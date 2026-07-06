import { clearSessionCookie } from "@/lib/session";

// Sign out = drop the cookie. Sessions live only inside the cookie, so there
// is nothing server-side to invalidate.

export async function POST() {
  return Response.json({ ok: true }, { headers: { "Set-Cookie": clearSessionCookie() } });
}
