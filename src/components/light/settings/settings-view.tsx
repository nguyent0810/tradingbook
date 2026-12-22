import { logout } from "@/app/actions/auth";
import { KeyValues } from "@/components/light/drawer";
import type { ApiKeyView } from "@/lib/api-keys";
import type { SystemStatusRow } from "@/lib/terminal/system-status";
import { ApiKeysCard } from "./api-keys-card";
import {
  DangerCard,
  PasswordCard,
  ProfileCard,
  TradingParamsCard,
  type CapitalLedgerSummary,
} from "./settings-forms";

export type SettingsViewProps = {
  trading: {
    accountEquityVnd: number | null;
    riskPerTradePct: number | null;
    maxPositionPct: number | null;
    liquidityCapPct: number | null;
  };
  capital: CapitalLedgerSummary;
  profile: { name: string | null; email: string };
  apiKeys: ApiKeyView[];
  maxApiKeys: number;
  systemStatus: SystemStatusRow[];
  /** Các dòng đã định dạng sẵn của phiên đăng nhập. */
  session: { email: string; expiresLabel: string; createdLabel: string };
};

/** Mục lục trong trang: mỗi mục trỏ tới tiêu đề (`h2`) của một thẻ. */
export const SETTINGS_SECTIONS = [
  { id: "lt-st-params", label: "Vốn và rủi ro" },
  { id: "lt-st-profile", label: "Hồ sơ" },
  { id: "lt-st-pw", label: "Mật khẩu" },
  { id: "lt-st-apikeys", label: "Khoá API" },
  { id: "lt-st-system", label: "Tình trạng hệ thống" },
  { id: "lt-st-session", label: "Phiên đăng nhập" },
  { id: "lt-st-danger", label: "Xoá tài khoản" },
] as const;

/**
 * Bố cục màn Cài đặt: mục lục bám bên trái, các thẻ xếp một cột bên phải theo
 * đúng thứ tự mục lục. Màn hẹp thì mục lục thành một hàng cuộn ngang phía trên.
 * Chỉ là lớp trình bày — dữ liệu do trang nạp, form giữ nguyên server action.
 */
export function SettingsView({
  trading,
  capital,
  profile,
  apiKeys,
  maxApiKeys,
  systemStatus,
  session,
}: SettingsViewProps) {
  return (
    <div className="lt-page" data-testid="f5-settings">
      <div>
        <div className="lt-head__kicker">Tài khoản · {session.email}</div>
        <h1 className="lt-head__title">Cài đặt</h1>
      </div>

      <div className="lt-st-layout">
        <nav className="lt-st-nav" aria-label="Mục trong Cài đặt">
          <ul>
            {SETTINGS_SECTIONS.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} className={s.id === "lt-st-danger" ? "lt-st-nav__danger" : undefined}>
                  {s.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="lt-st-main">
          <TradingParamsCard initial={trading} capital={capital} />
          <div className="lt-st-pair">
            <ProfileCard name={profile.name} email={profile.email} />
            <PasswordCard />
          </div>
          <ApiKeysCard keys={apiKeys} max={maxApiKeys} />
          <div className="lt-st-pair">
            <section className="lt-card" aria-labelledby="lt-st-system">
              <h2 id="lt-st-system" className="lt-card__title">
                Tình trạng hệ thống
              </h2>
              <ul className="lt-st-status">
                {systemStatus.map((row) => (
                  <li key={row.key}>
                    <span className="lt-dot" style={{ background: row.color }} />
                    <span className="lt-st-status__k">{row.key}</span>
                    <span className="lt-st-status__v lt-num" style={{ color: row.color }}>
                      {row.value}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="lt-card" aria-labelledby="lt-st-session">
              <h2 id="lt-st-session" className="lt-card__title">
                Phiên đăng nhập
              </h2>
              {/* Thiết bị và IP không được lưu vào phiên nên không hiển thị. */}
              <KeyValues
                rows={[
                  { k: "Tài khoản", v: session.email },
                  { k: "Hết hạn", v: session.expiresLabel },
                  { k: "Tạo tài khoản", v: session.createdLabel },
                ]}
              />
            </section>
          </div>

          {/* Chỉ hiện ≤ 640px: thanh trên di động không còn chỗ cho nút Đăng xuất.
              Máy tính giữ nút ở thanh trên nên thẻ này ẩn. */}
          <section className="lt-card lt-st-signout" aria-labelledby="lt-st-signout">
            <h2 id="lt-st-signout" className="lt-card__title">
              Đăng xuất
            </h2>
            <p className="lt-note">Kết thúc phiên trên thiết bị này.</p>
            <form action={logout}>
              <button type="submit" className="lt-btn" data-testid="settings-signout">
                Đăng xuất
              </button>
            </form>
          </section>

          <DangerCard />
        </div>
      </div>
    </div>
  );
}
