"use client";

import { startTransition, useEffect, useRef, type FormEvent } from "react";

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
 */
export function useKeepInput(
  state: { success?: boolean } | undefined,
  formAction: (data: FormData) => void,
  { resetOnSuccess = true }: { resetOnSuccess?: boolean } = {},
) {
  // Form vừa gửi: nhiều form có thể dùng chung một action (mỗi dòng một form).
  const submitted = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    if (state?.success && resetOnSuccess) submitted.current?.reset();
  }, [state, resetOnSuccess]);

  return {
    action: formAction,
    onSubmit: (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      submitted.current = event.currentTarget;
      const data = new FormData(event.currentTarget);
      startTransition(() => formAction(data));
    },
  };
}
