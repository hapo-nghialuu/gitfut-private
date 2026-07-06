import "server-only";

// Resolves a GitHub token to the login it belongs to — the one check both auth
// entry points (OAuth callback, pasted PAT) run before sealing a session. The
// login is what gates private scouting later (session.login must match the
// viewed card), so it must come from GitHub itself, never from user input.
// The token is used for the request and never logged.

const ENDPOINT = "https://api.github.com/graphql";
const REQUEST_TIMEOUT_MS = 8_000; // same socket-level bound as lib/github/client

export async function viewerLogin(token: string): Promise<string | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: "query { viewer { login } }" }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null; // 401 bad token, 403/429 limited — all read as "not signed in"
    const body = (await res.json()) as { data?: { viewer?: { login?: string } } };
    return body.data?.viewer?.login ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
