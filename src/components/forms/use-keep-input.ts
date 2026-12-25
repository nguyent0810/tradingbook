"use client";

import { startTransition, useEffect, useRef, type FormEvent } from "react";

type ActionResult = { success?: boolean } | undefined;

/**
 * Chạy `onSuccess` đúng MỘT lần cho mỗi kết quả thành công của một action.
 *
 * Không đủ nếu chỉ dựa vào mảng phụ thuộc: với `cacheComponents`, Next giữ trang
 * cũ trong `<Activity>` ẩn, và khi quay lại thì mọi effect chạy lại trong khi
 * state (kết quả cũ) vẫn còn.
 */
export function useOnSuccessOnce(state: ActionResult, onSuccess: () => void) {
  const handled = useRef<ActionResult>(undefined);
  useEffect(() => {
    if (!state?.success || handled.current === state) return;
    handled.current = state;
    onSuccess();
  }, [state, onSuccess]);
}

/**
 * Giữ nguyên những gì người dùng đã gõ khi máy chủ từ chối một form.
 *
 * React 19 tự gọi `form.reset()` sau khi `<form action={fn}>` chạy xong, KỂ CẢ
 * khi action trả về lỗi: ô không kiểm soát về giá trị mặc định, và `select`/nút
 * chọn có kiểm soát lệch khỏi state (màn hình tính theo state, FormData lấy từ
 * DOM). Ở đây form tự gửi trong `onSubmit`, nên React không đặt lại; form chỉ
 * được đặt lại khi action báo `success`, như trước.
 *
 * `action` vẫn được giữ để form gửi được trước khi trang hydrate xong.
 *
 * `resetOnSuccess: false` cho form mà mọi ô đều có kiểm soát: state của nó mới
 * là nguồn đúng, đặt lại DOM sẽ làm hai bên lệch nhau.
 *
 * `pending` cho form tự khoá bằng `<fieldset disabled={pending}>`: trình duyệt bỏ
 * tiêu điểm khỏi ô vừa bị khoá, nên hook trả nó về khi xong, trừ khi người dùng
 * đã sang chỗ khác. Phần tử có `data-focus-result` trong form được ưu tiên: đó là
 * chỗ cần đọc trước khi bấm tiếp. Dữ liệu gửi được đọc TRƯỚC khi form khoá, nên
 * ô bị khoá vẫn có mặt.
 */
export function useKeepInput(
  state: ActionResult,
  formAction: (data: FormData) => void,
  { resetOnSuccess = true, pending = false }: { resetOnSuccess?: boolean; pending?: boolean } = {},
) {
  // Form vừa gửi: nhiều form có thể dùng chung một action (mỗi dòng một form).
  const submitted = useRef<HTMLFormElement | null>(null);

  useOnSuccessOnce(state, () => {
    if (resetOnSuccess) submitted.current?.reset();
  });

  const focused = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const before = focused.current;
    if (pending || !before) return;
    focused.current = null;
    const form = submitted.current;
    const now = document.activeElement;
    // Nhấp vào ô đang khoá đưa tiêu điểm lên khung bao ngoài form (`main`): đó
    // vẫn là mất tiêu điểm, không phải người dùng đã sang chỗ khác.
    if (now && now !== before && !now.contains(form)) return;
    const target =
      form?.querySelector<HTMLElement>("[data-focus-result]") ??
      (before.isConnected ? before : form?.querySelector<HTMLElement>('button[type="submit"]'));
    target?.focus({ preventScroll: true });
  }, [pending]);

  return {
    action: formAction,
    onSubmit: (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      submitted.current = event.currentTarget;
      const active = document.activeElement;
      focused.current =
        active instanceof HTMLElement &&
        (event.currentTarget.contains(active) ||
          // Nút gửi có thể nằm ngoài form, nối bằng thuộc tính `form`.
          (active instanceof HTMLButtonElement && active.form === event.currentTarget))
          ? active
          : null;
      const data = new FormData(event.currentTarget);
      startTransition(() => formAction(data));
    },
  };
}
