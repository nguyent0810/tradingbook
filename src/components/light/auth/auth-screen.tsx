"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef } from "react";
import { login, register, type AuthState } from "@/app/actions/auth";

export type AuthMode = "login" | "register";

/**
 * Màn đăng nhập / đăng ký: nửa trái giới thiệu và ba cam kết, nửa phải là thẻ
 * biểu mẫu có hai tab.
 *
 * Hai tab là hai **route thật** (`/login`, `/register`) chứ không phải state cục
 * bộ: server action, redirect và deep link đang gắn với route, đổi sang tab ảo
 * sẽ phá cả ba. Tab không hoạt động là `<Link>` sang route kia.
 */
export function AuthScreen({
  mode,
  dbReachable,
}: {
  mode: AuthMode;
  dbReachable: boolean;
}) {
  const isRegister = mode === "register";
  const [state, formAction, pending] = useActionState<AuthState, FormData>(
    isRegister ? register : login,
    undefined
  );
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (state?.errors?.email) emailRef.current?.focus();
    else if (state?.errors?.password) passwordRef.current?.focus();
  }, [state?.errors]);

  const fieldErrors = state?.errors ?? {};

  return (
    <div className="lt-auth__split">
      <section className="lt-auth__intro" aria-label="Giới thiệu TradeLog">
        <div className="lt-auth__brand">
          <span className="lt-brand__mark" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 17l6-6 4 4 8-8" />
            </svg>
          </span>
          TradeLog
        </div>
        <div className="lt-auth__pitch">
          <h1 className="lt-auth__title">Lọc mã, lập kế hoạch, ghi nhật ký. Lệnh vẫn do bạn đặt.</h1>
          <p className="lt-auth__lead">
            Công cụ hỗ trợ quyết định cho swing trading cổ phiếu Việt Nam trên HOSE, HNX và UPCoM.
          </p>
        </div>
        <ul className="lt-auth__facts">
          <li>App không gửi lệnh tới broker.</li>
          <li>Mọi tín hiệu đang ở trạng thái Chưa kiểm chứng.</li>
          <li>Không phải chỉ dẫn giao dịch hay lời khuyên đầu tư.</li>
        </ul>
      </section>

      <main className="lt-auth__main">
        <div className="lt-auth__card">
          <nav className="lt-auth__tabs" aria-label="Chế độ xác thực">
            <Link href="/login" className="lt-auth__tab" aria-current={!isRegister ? "page" : undefined}>
              Đăng nhập
            </Link>
            <Link href="/register" className="lt-auth__tab" aria-current={isRegister ? "page" : undefined}>
              Đăng ký
            </Link>
          </nav>

          <form
            className="lt-auth__form"
            action={formAction}
            noValidate
            data-testid={isRegister ? "register-form" : "login-form"}
          >
            {state?.message ? (
              <div
                className="lt-auth__alert"
                role="alert"
                data-testid={isRegister ? "register-error" : "login-error"}
              >
                {state.message}
              </div>
            ) : null}

            {isRegister ? (
              <div className="lt-auth__field">
                <label htmlFor="auth-name">Họ tên</label>
                <input id="auth-name" name="name" autoComplete="name" placeholder="Không bắt buộc" />
                {fieldErrors.name ? <div className="lt-auth__alert">{fieldErrors.name.join(" · ")}</div> : null}
              </div>
            ) : null}

            <div className="lt-auth__field">
              <label htmlFor="auth-email">Tài khoản</label>
              <input
                ref={emailRef}
                id="auth-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                placeholder="ban@congty.vn"
                aria-invalid={fieldErrors.email ? true : undefined}
              />
              {fieldErrors.email ? <div className="lt-auth__alert">{fieldErrors.email.join(" · ")}</div> : null}
            </div>

            <div className="lt-auth__field">
              <label htmlFor="auth-password">Mật khẩu</label>
              <input
                ref={passwordRef}
                id="auth-password"
                name="password"
                type="password"
                autoComplete={isRegister ? "new-password" : "current-password"}
                required
                placeholder={isRegister ? "tối thiểu 6 ký tự" : undefined}
                aria-invalid={fieldErrors.password ? true : undefined}
              />
              {fieldErrors.password ? (
                <div className="lt-auth__alert">{fieldErrors.password.join(" · ")}</div>
              ) : null}
            </div>

            <button
              type="submit"
              className="lt-btn lt-btn--primary lt-auth__submit"
              data-testid={isRegister ? "register-submit" : "login-submit"}
              disabled={pending}
            >
              {pending
                ? isRegister
                  ? "Đang tạo…"
                  : "Đang đăng nhập…"
                : isRegister
                  ? "Tạo tài khoản"
                  : "Đăng nhập"}
            </button>

            <p className="lt-auth__meta">
              Phiên đăng nhập giữ trong 7 ngày. Tiếp tục nghĩa là bạn đồng ý với{" "}
              <Link href="/terms">Điều khoản</Link> và <Link href="/privacy">Chính sách riêng tư</Link>.
            </p>
          </form>

          {/* Chỉ một dòng trạng thái: mốc quét và số tác tử là dữ liệu vận hành,
              không hiển thị cho người chưa đăng nhập. */}
          <div className={`lt-auth__status${dbReachable ? "" : " lt-auth__status--down"}`}>
            <span className="lt-dot" aria-hidden="true" />
            Cơ sở dữ liệu · {dbReachable ? "sẵn sàng" : "không kết nối được"}
          </div>
        </div>
      </main>
    </div>
  );
}
