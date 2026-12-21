import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { getAccess } from "@/lib/tiktok/account";
import { queryCreatorInfo, TikTokApiError } from "@/lib/tiktok/api";

/**
 * Latest creator info for the Post to TikTok screen. Fetched fresh every time
 * the screen renders — TikTok requires the form to reflect current settings.
 */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const access = await getAccess(session.userId);
  if (!access.ok) return NextResponse.json({ error: access.reason }, { status: 409 });

  try {
    const info = await queryCreatorInfo(access.accessToken);
    return NextResponse.json({ creator: info });
  } catch (err) {
    if (err instanceof TikTokApiError) {
      return NextResponse.json({ error: err.code }, { status: err.httpStatus === 401 ? 409 : 502 });
    }
    return NextResponse.json({ error: "tiktok_unreachable" }, { status: 502 });
  }
}
