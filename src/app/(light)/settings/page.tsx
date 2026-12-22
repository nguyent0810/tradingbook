import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { loadSystemStatus } from "@/lib/terminal/system-status";
import { GAP, fmtSessionStamp } from "@/lib/format/vn";
import { SettingsView } from "@/components/light/settings/settings-view";
import { listApiKeys, MAX_API_KEYS_PER_USER } from "@/lib/api-keys";
import { correctableCapitalEvents, netDepositsOf } from "@/lib/risk-locks/capital-ledger";
import "@/styles/light-settings.css";

export const metadata: Metadata = {
  title: "Cài đặt — TradeLog",
  description: "Vốn và rủi ro, hồ sơ, mật khẩu và tình trạng hệ thống.",
};

function SettingsSkeleton() {
  const block = (h: number) => (
    <div style={{ height: h, borderRadius: 8, background: "var(--lt-line)" }} />
  );
  return (
    <div className="lt-page" aria-busy="true" data-testid="settings-loading">
      <div style={{ height: 40, width: 200, borderRadius: 8, background: "var(--lt-line)" }} />
      <div className="lt-st-layout">
        <div className="lt-st-nav">{block(240)}</div>
        <div className="lt-st-main">
          {block(420)}
          {block(220)}
        </div>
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
    <SettingsView
      trading={{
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
      profile={{ name: user?.name ?? null, email: user?.email ?? session.email }}
      apiKeys={apiKeys}
      maxApiKeys={MAX_API_KEYS_PER_USER}
      systemStatus={systemStatus}
      session={{
        email: session.email,
        expiresLabel: session.expiresAt ? fmtSessionStamp(new Date(session.expiresAt)) : GAP,
        createdLabel: user?.createdAt ? fmtSessionStamp(user.createdAt) : GAP,
      }}
    />
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <SettingsContent />
    </Suspense>
  );
}
