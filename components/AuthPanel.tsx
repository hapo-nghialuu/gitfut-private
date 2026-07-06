"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Lock, LockOpen, LogOut } from "lucide-react";

// Floating auth pill — fixed bottom-left, the mirror of BuyMeACoffee's
// bottom-right slot, mounted per-screen as a sibling of <main> for the same
// z-stacking reason. Signed out on your own card it offers "include private
// repos" (OAuth or pasted PAT — session cookie only, nothing stored
// server-side); signed in it shows the private-access state + sign out. The
// teaser is phrased "your card?" because signing in only ever enriches your
// OWN card — it can never reveal someone else's private data.
export default function AuthPanel({
  sessionLogin,
  viewedLogin,
  privateAccess,
}: {
  sessionLogin: string | null;
  viewedLogin: string;
  privateAccess: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pat, setPat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSelf = sessionLogin !== null && sessionLogin.toLowerCase() === viewedLogin.toLowerCase();

  const signOut = async () => {
    setBusy(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const submitPat = async () => {
    const token = pat.trim();
    if (!token || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/pat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(body?.error ?? "GitHub rejected that token.");
        return;
      }
      setPat(""); // never keep the token in state longer than the request
      setOpen(false);
      router.refresh(); // re-renders the page; a self-match re-scouts with private data
    } catch {
      setError("Couldn't reach the server.");
    } finally {
      setBusy(false);
    }
  };

  const shell =
    "fixed bottom-[clamp(14px,3vh,22px)] left-[clamp(14px,3vw,22px)] z-40 rounded-[14px] border border-line bg-panel/90 text-[12.5px] leading-none text-ink-soft shadow-[0_8px_24px_-8px_rgba(1,4,9,.7)] backdrop-blur-[6px]";

  // Signed in — status + sign out. The PRIVATE ACCESS pill lives here, outside
  // ResultView's captureRef, so downloaded/shared card images stay clean.
  if (sessionLogin !== null) {
    return (
      <div className={`${shell} flex h-[44px] items-center gap-[10px] px-[14px]`}>
        {isSelf && privateAccess ? (
          <span className="flex items-center gap-[6px] font-semibold text-brand">
            <LockOpen size={14} aria-hidden />
            SCOUTED WITH PRIVATE ACCESS
          </span>
        ) : (
          <span className="flex items-center gap-[6px]">
            <Lock size={14} aria-hidden className="text-ink-faint" />
            signed in as <strong className="text-ink">@{sessionLogin}</strong>
          </span>
        )}
        <button
          type="button"
          onClick={signOut}
          disabled={busy}
          aria-label="Sign out"
          title="Sign out"
          className="flex cursor-pointer items-center gap-[4px] text-ink-faint transition hover:text-ink disabled:opacity-50"
        >
          <LogOut size={13} aria-hidden />
          <span className="max-[560px]:hidden">sign out</span>
        </button>
      </div>
    );
  }

  // Signed out, collapsed: the teaser pill.
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${shell} flex h-[44px] cursor-pointer items-center gap-[8px] px-[16px] font-semibold transition-all duration-200 ease-out hover:-translate-y-[1px] hover:border-brand/50 hover:text-ink`}
      >
        <Lock size={14} aria-hidden className="text-brand" />
        <span>
          your card? <span className="text-brand">include private repos</span>
        </span>
      </button>
    );
  }

  return (
    <div className={`${shell} w-[min(320px,calc(100vw-28px))] p-[14px]`}>
      <div className="flex items-center justify-between">
        <span className="font-semibold text-ink">Include your private repos</span>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
          aria-label="Close"
          className="cursor-pointer text-ink-faint transition hover:text-ink"
        >
          ✕
        </button>
      </div>
      <p className="mt-[8px] text-[11.5px] leading-[1.45] text-ink-faint">
        Only affects <strong className="text-ink-soft">your own</strong> card, only in this browser session. Your token
        stays in an encrypted cookie — never stored on the server. Public embeds keep showing the public card.
      </p>
      {/* Full-page navigation on purpose: the route 302s to GitHub's authorize
          screen, so it must not be a <Link> (client nav/prefetch would fire the
          OAuth flow ahead of the click). */}
      <button
        type="button"
        onClick={() => window.location.assign("/api/auth/login")}
        className="font-display mt-[12px] flex h-[38px] w-full cursor-pointer items-center justify-center gap-[8px] rounded-[10px] bg-brand text-[13px] tracking-[.04em] text-[#04130a] transition hover:bg-brand-hi"
      >
        SIGN IN WITH GITHUB
      </button>
      <div className="mt-[10px] flex items-center gap-[8px] text-[10.5px] tracking-[.1em] text-ink-faint">
        <span className="h-px flex-1 bg-line" />
        OR PASTE A TOKEN
        <span className="h-px flex-1 bg-line" />
      </div>
      <div className="mt-[10px] flex items-center gap-[8px]">
        <input
          type="password"
          value={pat}
          onChange={(e) => setPat(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submitPat()}
          placeholder="ghp_… (classic PAT, repo scope)"
          autoComplete="off"
          className="h-[36px] min-w-0 flex-1 rounded-[8px] border border-white/[0.08] bg-white/[0.025] px-[10px] text-[12px] text-ink outline-none transition placeholder:text-ink-faint focus:border-brand/50"
        />
        <button
          type="button"
          onClick={submitPat}
          disabled={busy || !pat.trim()}
          aria-label="Use this token"
          className="flex h-[36px] w-[36px] cursor-pointer items-center justify-center rounded-[8px] border border-white/[0.08] bg-white/[0.025] text-brand transition hover:border-brand/50 disabled:cursor-default disabled:opacity-40"
        >
          <KeyRound size={15} aria-hidden />
        </button>
      </div>
      {error && <p className="mt-[8px] text-[11.5px] text-[#ff7b72]">{error}</p>}
    </div>
  );
}
