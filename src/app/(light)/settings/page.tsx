import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { logout } from "@/app/actions/auth";
import { prisma } from "@/lib/prisma";
import { loadSystemStatus } from "@/lib/terminal/system-status";
import { GAP, fmtSessionStamp } from "@/lib/format/vn";
import {
  DangerCard,
  PasswordCard,
  ProfileCard,
  TradingParamsCard,
} from "@/components/light/settings/settings-forms";
import { ApiKeysCard } from "@/components/light/settings/api-keys-card";
import { KeyValues } from "@/components/light/drawer";
import { listApiKeys, MAX_API_KEYS_PER_USER } from "@/lib/api-keys";
import { correctableCapitalEvents, netDepositsOf } from "@/lib/risk-locks/capital-ledger";
import "@/styles/light-settings.css";

export const metadata: Metadata = {
  title: "Cài đặt — TradeLog",
  description: "Vốn và rủi ro, hồ sơ, mật khẩu và tình trạng hệ thống.",
};

function SettingsSkeleton() {
  const block = (h: number) => <div style={{ height: h, borderRadius: 16, background: "#ecece7" }} />;
  return (
    <div className="lt-page" aria-busy="true" data-testid="settings-loading">
      <div style={{ height: 40, width: 200, borderRadius: 12, background: "#ecece7" }} />
      <div className="lt-st-layout">
        <div className="lt-st-main">
          {block(420)}
          {block(220)}
        </div>
        <div className="lt-st-side">{block(300)}</div>
      </div>
    </div>
  );
}

async function SettingsContent() {
  const session = await getSession();
  if (!session) redirect("/login");

  const [settings, user, systemStatus, capitalEvents, apiKeys] = await Promise.all([
    prisma.userTradingSettings.findUnique({
      where: { userId: session.userId },
      select: {
        accountEquityVnd: true,
        riskPerTradePct: true,
        maxPositionPct: true,
        liquidityCapPct: true,
      },
    }),
    prisma.user.findUnique({
      where: { id: session.userId },
      select: { name: true, email: true, createdAt: true },
    }),
    loadSystemStatus(),
    prisma.capitalEvent.findMany({
      where: { userId: session.userId },
      select: {
        id: true,
        kind: true,
        amountVnd: true,
        occurredAt: true,
        reason: true,
        correctsEventId: true,
        createdAt: true,
      },
    }),
    listApiKeys(session.userId),
  ]);

  // Vốn hiển thị là vốn nạp ròng theo sổ nạp/rút (#32); sổ trống thì dùng giá trị cũ.
  const ledgerNet = capitalEvents.length > 0 ? netDepositsOf(capitalEvents) : null;
  const correctables = correctableCapitalEvents(capitalEvents, new Date());

  return (
    <div className="lt-page" data-testid="f5-settings">
      <div>
        <div className="lt-head__kicker">Tài khoản</div>
        <h1 className="lt-head__title">Cài đặt</h1>
      </div>

      <div className="lt-st-layout">
        <div className="lt-st-main">
          <TradingParamsCard
            initial={{
              accountEquityVnd: ledgerNet ?? settings?.accountEquityVnd ?? null,
              riskPerTradePct: settings?.riskPerTradePct ?? null,
              maxPositionPct: settings?.maxPositionPct ?? null,
              liquidityCapPct: settings?.liquidityCapPct ?? null,
            }}
            capital={{
              hasLedger: capitalEvents.length > 0,
              correctables: correctables.map((c) => ({
                id: c.event.id,
                kind: c.event.kind,
                amountVnd: c.event.amountVnd,
                effectiveAmountVnd: c.effectiveAmountVnd,
                recordedAt: c.event.createdAt.toISOString(),
                deadline: c.deadline.toISOString(),
              })),
            }}
          />
          <div className="lt-st-pair">
            <ProfileCard name={user?.name ?? null} email={user?.email ?? session.email} />
            <PasswordCard />
          </div>
          <ApiKeysCard keys={apiKeys} max={MAX_API_KEYS_PER_USER} />
          <DangerCard />
        </div>

        <div className="lt-st-side">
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
                {
                  k: "Hết hạn",
                  v: session.expiresAt ? fmtSessionStamp(new Date(session.expiresAt)) : GAP,
                },
                { k: "Tạo tài khoản", v: user?.createdAt ? fmtSessionStamp(user.createdAt) : GAP },
              ]}
            />
          </section>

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
        </div>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <SettingsContent />
    </Suspense>
  );
}
