import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSession } from "@/lib/session";
import { saveConnection } from "@/lib/tiktok/account";
import { fetchDisplayName } from "@/lib/tiktok/api";
import { getTikTokConfig } from "@/lib/tiktok/config";
import { exchangeCode } from "@/lib/tiktok/oauth";

const STATE_COOKIE = "tiktok_oauth_state";

function sameState(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** TikTok sends the user back here with a one-time code (or an error). */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const back = (error?: string) =>
    NextResponse.redirect(new URL(error ? `/tiktok?error=${error}` : "/tiktok?connected=1", request.url));

  const session = await getSession();
  if (!session) return NextResponse.redirect(new URL("/login", request.url));

  const config = getTikTokConfig();
  if (!config) return back("not_configured");

  const store = await cookies();
  const expected = store.get(STATE_COOKIE)?.value;
  store.delete({ name: STATE_COOKIE, path: "/api/tiktok" });

  const state = url.searchParams.get("state");
  if (!expected || !state || !sameState(expected, state)) return back("state_mismatch");

  // The user declined, or TikTok refused the authorization.
  if (url.searchParams.get("error")) return back("denied");

  const code = url.searchParams.get("code");
  if (!code) return back("denied");

  try {
    const tokens = await exchangeCode(config, code);
    if (!tokens.scope.split(",").includes("video.publish")) return back("scope_missing");
    let displayName: string | null = null;
    try {
      displayName = await fetchDisplayName(tokens.accessToken);
    } catch {
      // Name is cosmetic; the connection is still valid without it.
    }
    await saveConnection(session.userId, tokens, displayName);
  } catch {
    return back("exchange_failed");
  }
  return back();
}
