import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSession } from "@/lib/session";
import { getTikTokConfig } from "@/lib/tiktok/config";
import { buildAuthorizeUrl } from "@/lib/tiktok/oauth";

const STATE_COOKIE = "tiktok_oauth_state";

/** Starts Login Kit: remembers a one-time state value and sends the user to TikTok. */
export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.redirect(new URL("/login", request.url));

  const config = getTikTokConfig();
  if (!config) return NextResponse.redirect(new URL("/tiktok?error=not_configured", request.url));

  const state = randomBytes(24).toString("base64url");
  const store = await cookies();
  store.set(STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/tiktok",
    maxAge: 600,
  });
  return NextResponse.redirect(buildAuthorizeUrl(config, state));
}
