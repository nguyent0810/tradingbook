import { NextResponse } from "next/server";
import { requestUserId } from "@/lib/api-keys";
import { userBlobPrefix } from "@/lib/tiktok/media";
import { getAccess } from "@/lib/tiktok/account";
import { queryCreatorInfo, TikTokApiError } from "@/lib/tiktok/api";

/**
 * Latest creator info for the Post to TikTok screen. Fetched fresh every time
 * the screen renders — TikTok requires the form to reflect current settings.
 */
export async function GET(request: Request) {
  const userId = await requestUserId(request);
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let access;
  try {
    access = await getAccess(userId);
  } catch (err) {
    // An answer with a code, so the CLI can tell that the key itself was good.
    console.error("[tiktok] no access token for creator info", err);
    return NextResponse.json({ error: "tiktok_unreachable" }, { status: 502 });
  }
  if (!access.ok) return NextResponse.json({ error: access.reason }, { status: 409 });

  try {
    const info = await queryCreatorInfo(access.accessToken);
    // `uploadPrefix` tells a client without the page (the CLI) where its files go.
    return NextResponse.json({ creator: info, uploadPrefix: userBlobPrefix(userId) });
  } catch (err) {
    if (err instanceof TikTokApiError) {
      return NextResponse.json({ error: err.code }, { status: err.httpStatus === 401 ? 409 : 502 });
    }
    return NextResponse.json({ error: "tiktok_unreachable" }, { status: 502 });
  }
}
