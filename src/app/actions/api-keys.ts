"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createApiKey, MAX_API_KEYS_PER_USER, revokeApiKey } from "@/lib/api-keys";
import { getSession } from "@/lib/session";

export type ApiKeyState =
  | { message?: string; success?: boolean; /** Shown once, never stored. */ key?: string }
  | undefined;

const NameSchema = z.string().trim().min(1, "Hãy đặt tên cho khoá.").max(60, "Tên khoá tối đa 60 ký tự.");

/** Creates a personal API key and returns it once, for the user to copy. */
export async function createApiKeyAction(
  _prev: ApiKeyState,
  formData: FormData
): Promise<ApiKeyState> {
  const session = await getSession();
  if (!session) return { message: "Phiên đăng nhập đã hết hạn — vui lòng đăng nhập lại." };

  const name = NameSchema.safeParse(formData.get("name"));
  if (!name.success) return { message: name.error.issues[0]?.message ?? "Tên khoá không hợp lệ." };

  const key = await createApiKey(session.userId, name.data);
  if (!key) {
    return { message: `Mỗi tài khoản có tối đa ${MAX_API_KEYS_PER_USER} khoá. Hãy thu hồi một khoá cũ trước.` };
  }
  revalidatePath("/settings");
  return { success: true, key };
}

/** Deletes one of the user's own keys; the key stops working immediately. */
export async function revokeApiKeyAction(formData: FormData): Promise<void> {
  const session = await getSession();
  if (!session) return;
  const id = formData.get("id");
  if (typeof id !== "string" || !id) return;
  await revokeApiKey(session.userId, id);
  revalidatePath("/settings");
}
