"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/session";
import { disconnect } from "@/lib/tiktok/account";

/** Revokes the app's access at TikTok and deletes the stored tokens. */
export async function disconnectTikTok(): Promise<void> {
  const session = await getSession();
  if (!session) return;
  await disconnect(session.userId);
  revalidatePath("/tiktok");
  revalidatePath("/settings");
}
