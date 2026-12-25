"use client";

import { startTransition, useLayoutEffect, useRef, type FormEvent } from "react";

type ActionResult = { success?: boolean } | undefined;

/**
 * Chạy `onSuccess` đúng MỘT lần cho mỗi kết quả thành công của một action.
 *
 * Không đủ nếu chỉ dựa vào mảng phụ thuộc: với `cacheComponents`, Next giữ trang
 * cũ trong `<Activity>` ẩn, và khi quay lại thì mọi effect chạy lại trong khi
 * state (kết quả cũ) vẫn còn.
 *
 * Các hook trong tệp này dùng layout effect, không dùng effect thường: effect
 * thường của lần lưu trước có thể chạy SAU khi người dùng đã bấm tiếp, và khi đó
 * nó xoá lựa chọn mới hoặc nhận nhầm lần gửi sau là đã xong.
 */
export function useOnSuccessOnce(state: ActionResult, onSuccess: () => void) {
  const handled = useRef<ActionResult>(undefined);
  useLayoutEffect(() => {
    if (!state?.success || handled.current === state) return;
    handled.current = state;
    onSuccess();
  }, [state, onSuccess]);
}

/**
 * Kết quả vừa có thì cuộn vừa đủ cho nó lộ ra (ở điện thoại, thanh mục cố định
 * dưới đáy che dòng cuối; `scroll-padding` trong light.css đã chừa chỗ). Mỗi kết
 * quả một lần: quay lại trang không làm màn hình tự nhảy.
 */
export function useRevealResult<T extends HTMLElement>(result: unknown) {
  const ref = useRef<T>(null);
  const shown = useRef<unknown>(undefined);
  useLayoutEffect(() => {
    if (!ref.current || shown.current === result) return;
    shown.current = result;
    ref.current.scrollIntoView?.({ block: "nearest" });
  }, [result]);
  return ref;
}

/**
 * Từ lúc gửi tới lúc nhả phím, Enter lặp không bấm gì: tiêu điểm được trả về nút
 * gửi khi xong, nên giữ phím sẽ gửi thêm lần nữa.
 */
function swallowHeldEnter(event: KeyboardEvent) {
  if (event.type === "keydown" && event.repeat) {
    if (event.key === "Enter") event.preventDefault();
    return;
  }
  if (event.type === "keyup" && event.key !== "Enter") return;
  window.removeEventListener("keydown", swallowHeldEnter, true);
  window.removeEventListener("keyup", swallowHeldEnter, true);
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
  const awaiting = useRef(false);
  const home = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (pending || !awaiting.current) return;
    awaiting.current = false;
    const before = focused.current;
    focused.current = null;
    const form = submitted.current;
    const now = document.activeElement;
    // Nhấp vào ô đang khoá đưa tiêu điểm lên khung bao ngoài form (`main`): đó
    // vẫn là mất tiêu điểm, không phải người dùng đã sang chỗ khác.
    // (Form có thể đã rời trang, nên hỏi theo khung chứa nó.)
    const around = form?.isConnected ? form : home.current;
    if (now && now !== document.body && now !== before && !now.contains(around)) return;
    const result = form?.querySelector<HTMLElement>("[data-focus-result]");
    if (result) {
      result.focus({ preventScroll: true });
      result.scrollIntoView?.({ block: "nearest" });
      return;
    }
    // Không ô nào giữ tiêu điểm lúc gửi (Safari không đưa tiêu điểm vào nút khi
    // nhấp chuột) thì không có gì để trả về.
    if (!before) return;
    // Cả form có thể đã biến mất vì thao tác thành công: khi đó về câu báo kết quả
    // (`data-focus-fallback`) của khung chứa nó.
    const target = before.isConnected
      ? before
      : form?.isConnected
        ? form.querySelector<HTMLElement>('button[type="submit"]')
        : home.current?.querySelector<HTMLElement>("[data-focus-fallback]");
    target?.focus({ preventScroll: true });
  }, [pending]);

  return {
    action: formAction,
    onSubmit: (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      submitted.current = event.currentTarget;
      window.addEventListener("keydown", swallowHeldEnter, true);
      window.addEventListener("keyup", swallowHeldEnter, true);
      awaiting.current = true;
      home.current = event.currentTarget.closest("section");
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
