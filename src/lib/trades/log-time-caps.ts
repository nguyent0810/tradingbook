/**
 * Server read + evaluation of the ADR 0005 hard caps for a trade about to be
 * logged: reads the user's open trades, then runs the pure `evaluateLogCaps`.
 * Fails closed: open trades that cannot be read are an error, never "no open
 * trades", because that would silently drop the caps.
 */
import { loadOpenTrades } from "./load-screen-trade-suggestions";
import { evaluateLogCaps, type LogCapsVerdict, type NewTradeForCaps } from "./risk-caps";

export type LogCapsResult =
  | { ok: true; verdict: LogCapsVerdict }
  | { ok: false; error: string };

export async function checkLogTimeCaps(p: {
  userId: string;
  equityVnd: number;
  newTrade: NewTradeForCaps;
}): Promise<LogCapsResult> {
  const open = await loadOpenTrades(p.userId);
  if (open.value == null) {
    return {
      ok: false,
      error: `Không đọc được các lệnh đang mở nên không kiểm được trần rủi ro mở và trần ngành. ${open.error ?? ""}`.trim(),
    };
  }
  return {
    ok: true,
    verdict: evaluateLogCaps({
      equityVnd: p.equityVnd,
      openTrades: open.value,
      newTrade: p.newTrade,
      asOf: new Date(),
    }),
  };
}
