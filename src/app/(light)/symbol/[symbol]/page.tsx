import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { SymbolScreen } from "@/components/light/symbol/symbol-screen";
import { buildF7ViewModel, pickForeignPoint, type Bar } from "@/lib/symbol/terminal/f7-view-model";
import { loadTerminalVerdict } from "@/lib/terminal/load-terminal-verdict";
import { getMarketRegimeFromDb } from "@/lib/playbook/get-market-regime";
import { readLiveGate1 } from "@/lib/terminal/gate1-live";
import { loadScreenTradeSuggestions } from "@/lib/trades/load-screen-trade-suggestions";
import { loadRsDiagnosticUiForSymbols } from "@/lib/scanner/gate2/load-rs-diagnostics";
import { getExpectedLatestSessionFromIndexBars } from "@/lib/scanner/expected-session";
import { fmtSessionDate } from "@/lib/format/vn";
import { getLatestDailyScanRun, toCandidateRows } from "@/lib/scanner/setups-queries";
import { isSmokeSetupCandidateRow } from "@/lib/scanner/production-smoke-markers";
import { scanBehindMarketNotice } from "@/lib/terminal/scan-session-staleness";
import { fetchMarketFreshnessDto } from "@/lib/market/market-freshness-dto";
import "@/styles/light-symbol.css";

/** Số phiên nến hiển thị trên biểu đồ. */
const CHART_SESSIONS = 64;
/**
 * Phiên nạp thêm trước khung vẽ để MA50 có giá trị ngay từ nến đầu tiên (#44):
 * MA50 của phiên đầu khung cần 49 phiên trước nó. Các phiên này không được vẽ.
 */
const MA_WARMUP_SESSIONS = 49;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ symbol: string }>;
}): Promise<Metadata> {
  const { symbol } = await params;
  const code = symbol.toUpperCase();
  return {
    title: `${code} — TradeLog`,
    description: `Chi tiết mã ${code}: nến ngày, bảng giá, chỉ báo kỹ thuật và lịch sử bộ quét.`,
  };
}

function SymbolSkeleton() {
  const block = (h: number, w: string = "100%") => (
    <div style={{ height: h, width: w, borderRadius: 8, background: "var(--lt-line)" }} />
  );
  return (
    <div className="lt-page" aria-busy="true" aria-label="Đang tải chi tiết mã">
      {block(64, "40%")}
      {block(360)}
      <div className="lt-row">
        <div className="lt-grow">{block(180)}</div>
        <div className="lt-side">{block(180)}</div>
      </div>
    </div>
  );
}

async function SymbolContent({ symbolKey }: { symbolKey: string }) {
  const session = await getSession();
  if (!session) redirect("/login");

  const stockSymbol = await prisma.stockSymbol.findUnique({
    where: { symbol: symbolKey },
    select: { id: true, symbol: true, exchange: true },
  });
  if (!stockSymbol) notFound();

  // Lỗi của các nguồn PHỤ gom về đây rồi hiện thành bằng chứng thật; nuốt im
  // sẽ khiến ô trống vì hỏng truy vấn trông y hệt ô trống vì mã chưa đủ dữ liệu.
  //
  // Hai nguồn CỐT LÕI — nến ngày và phán quyết phiên — cố tình KHÔNG bắt lỗi:
  // không có nến thì không có màn để vẽ, và không có phán quyết thì mọi ràng
  // buộc khối lượng đều vô nghĩa. Chúng ném lên `error.tsx` của route để người
  // dùng thấy một trang lỗi có bằng chứng, thay vì một màn trông như bình
  // thường nhưng rỗng ruột.
  const errors: string[] = [];

  /** Nguồn phụ: hỏng thì ghi bằng chứng và trả `fallback`, không sập cả màn. */
  function optional<T>(label: string, fallback: T) {
    return (e: unknown): T => {
      console.error(`[symbol] ${label} failed:`, e);
      errors.push(`${label} thất bại: ${String(e)}`);
      return fallback;
    };
  }

  const [
    barRows,
    latestScan,
    contextRow,
    foreign,
    verdict,
    regime,
    scanHistory,
    marketSession,
    freshness,
  ] = await Promise.all([
      prisma.stockDailyBar.findMany({
        where: { symbolId: stockSymbol.id },
        orderBy: { date: "desc" },
        take: CHART_SESSIONS + MA_WARMUP_SESSIONS,
        select: { date: true, open: true, high: true, low: true, close: true, volume: true },
      }),
      // Ứng viên phải thuộc **lần quét gần nhất**, đúng nguồn mà F2 dùng. Lấy
      // hàng `setupCandidate` mới nhất theo `barDate` sẽ cho phép ghi lệnh từ một
      // mã đã rớt khỏi Cổng 2 từ nhiều phiên trước.
      getLatestDailyScanRun()
        .then((run) => ({
          run,
          candidate: toCandidateRows(run).find((c) => c.symbolId === stockSymbol.id) ?? null,
        }))
        .catch(optional("getLatestDailyScanRun()", { run: null, candidate: null })),
      prisma.symbolMarketContextDaily
        .findFirst({
          where: { symbolId: stockSymbol.id },
          orderBy: { sessionDate: "desc" },
          select: {
            sessionDate: true,
            close: true,
            volMa20: true,
            volRatioMa20: true,
            foreignNetValue1d: true,
          },
        })
        .catch(optional("prisma.symbolMarketContextDaily.findFirst()", null)),
      // Dòng mới nhất CÓ giá trị ròng: một dòng mới hơn nhưng null không được che
      // dòng có số, để ô còn nêu được "số gần nhất thuộc phiên nào".
      prisma.foreignTradeDaily
        .findFirst({
          where: { symbolId: stockSymbol.id, netValueVnd: { not: null } },
          orderBy: { sessionDate: "desc" },
          select: { sessionDate: true, netValueVnd: true },
        })
        .catch(optional("prisma.foreignTradeDaily.findFirst()", null)),
      loadTerminalVerdict(),
      // Cùng lời gọi (đã cache) F1/F2 dùng cho Cổng 1 của gợi ý lệnh.
      getMarketRegimeFromDb("VNINDEX"),
      // Lấy dư rồi lọc smoke trong bộ nhớ: marker nằm trong `reasons` (JSON) nên
      // không lọc được bằng `where`. Không lọc thì một hàng do lần quét kiểm thử
      // sinh ra sẽ hiện trong "LỊCH SỬ BỘ QUÉT" y như một lần đạt Cổng 2 thật.
      prisma.setupCandidate
        .findMany({
          where: { symbolId: stockSymbol.id },
          orderBy: { barDate: "desc" },
          take: 24,
          select: { barDate: true, quality: true, rankScore: true, reasons: true },
        })
        .catch(optional("prisma.setupCandidate.findMany()", [])),
      getExpectedLatestSessionFromIndexBars(prisma).catch(
        optional("getExpectedLatestSessionFromIndexBars()", null as Date | null)
      ),
      // Độ trễ dữ liệu so với phiên đáng lẽ đã nhập. Đọc hỏng thì băng không hiện;
      // lỗi đọc đã được ghi ở các nguồn khác nên không thêm vào `errors`.
      fetchMarketFreshnessDto(prisma).catch((e) => {
        console.error("[symbol] market freshness failed:", e);
        return null;
      }),
    ]);

  const bars: Bar[] = barRows.slice().reverse();


  const candidateRow = latestScan.candidate;

  // RS20 và gợi ý lệnh không phụ thuộc nhau ⇒ nạp song song.
  //
  // Gợi ý lệnh (#16) từ CÙNG bộ nạp với F1 và F2: ADV tại phiên của thiết lập
  // (đúng mốc server action dùng khi ghi lệnh), cài đặt size, lệnh đang mở và
  // phán quyết phiên. Nến được nạp tới phiên mới nhất của chính mã này — không
  // mã nào có nến mới hơn nến của chính nó, nên bộ nến giống hệt F2 nạp.
  // Vốn tài khoản cho phiếu ghi lệnh cũng lấy từ đây (cùng hàm, một lần đọc).
  const [rsMap, suggestions] = await Promise.all([
    // Không có nến ⇒ không có phiên nào để đo RS. Lấy `new Date()` làm phiên là
    // tự đặt ra một mốc không có thật; bỏ hẳn truy vấn và để RS20 là gap.
    bars.length > 0
      ? loadRsDiagnosticUiForSymbols(prisma, [stockSymbol.symbol], bars[bars.length - 1].date)
          .catch(optional("loadRsDiagnosticUiForSymbols()", new Map()))
      : Promise.resolve(new Map()),
    loadScreenTradeSuggestions({
      userId: session.userId,
      candidates: candidateRow ? [candidateRow] : [],
      latestSession: bars.length > 0 ? bars[bars.length - 1].date : null,
      expectedSession: marketSession,
      gate1Level: readLiveGate1(regime).level,
      verdictLevel: verdict.level,
    }),
  ]);
  errors.push(...suggestions.errors);
  const equityVnd = suggestions.sizingDefaults.equityVnd;

  // Còn ô "GTGD 20N" trên bảng giá là một thống kê thị trường — ở đó phiên MỚI
  // NHẤT mới đúng. Hai con số này trả lời hai câu hỏi khác nhau.
  //
  // Cả hai truy vấn bối cảnh lấy dòng MỚI NHẤT của mã, không lọc ngày: khi nguồn
  // ngừng cập nhật, dòng đó có thể cũ nhiều tuần. Dòng bối cảnh không thuộc phiên
  // của nến mới nhất thì bỏ — GTGD 20N và khối lượng so với MA20 để trống thay vì
  // hiện số của phiên khác như số của phiên đang xem.
  const latestBarDate = bars.length > 0 ? bars[bars.length - 1].date : null;
  const isLatestBarSession = (d: Date) =>
    latestBarDate != null &&
    d.toISOString().slice(0, 10) === latestBarDate.toISOString().slice(0, 10);
  const context = contextRow && isLatestBarSession(contextRow.sessionDate) ? contextRow : null;
  // Khối ngoại có hai nguồn: bảng khối ngoại và dòng bối cảnh của mã. Giữ phiên
  // của con số để view model tự quyết hiện hay ẩn.
  const foreignPoint = pickForeignPoint(
    [
      foreign ? { netVnd: foreign.netValueVnd, sessionDate: foreign.sessionDate } : null,
      contextRow
        ? { netVnd: contextRow.foreignNetValue1d, sessionDate: contextRow.sessionDate }
        : null,
    ],
    latestBarDate,
  );
  const avgValue20Vnd =
    context?.close != null && context.volMa20 != null
      ? context.close * 1000 * context.volMa20
      : null;

  // Sức khoẻ thiết lập cần cả bảng theo dõi; ở màn này chỉ lấy mức đã lưu nếu có.
  const watch = candidateRow
    ? await prisma.setupWatchItem
        .findFirst({
          where: { symbolId: stockSymbol.id },
          orderBy: { updatedAt: "desc" },
          select: { healthLevel: true, healthScore: true },
        })
        .catch(optional("prisma.setupWatchItem.findFirst()", null))
    : null;

  // Hàng do lần quét kiểm thử sinh ra không phải một lần đạt Cổng 2 thật.
  const realScanHistory = scanHistory
    .filter((row) => !isSmokeSetupCandidateRow({ symbol: stockSymbol.symbol, reasons: row.reasons }))
    .slice(0, 8);

  const model = buildF7ViewModel({
    symbol: stockSymbol.symbol,
    exchange: stockSymbol.exchange,
    bars,
    chartSessions: CHART_SESSIONS,
    candidate: candidateRow
      ? {
          id: candidateRow.id,
          quality: candidateRow.quality,
          rankScore: candidateRow.rankScore,
          healthLevel: watch?.healthLevel ?? null,
          healthScore: watch?.healthScore ?? null,
          // Số phiên nền chỉ nằm trong JSON `reasons` dạng chữ, không có cột
          // cấu trúc nào — để gap thay vì tách chuỗi rồi đoán.
          baseSessions: null,
        }
      : null,
    suggestion: candidateRow ? (suggestions.bySetupId.get(candidateRow.id) ?? null) : null,
    prospectiveN: suggestions.prospectiveN,
    avgValue20Vnd,
    volumeRatioMa20: context?.volRatioMa20 ?? null,
    foreignNetVnd: foreignPoint?.netVnd ?? null,
    foreignSessionDate: foreignPoint?.sessionDate ?? null,
    rs20SpreadPct: rsMap.get(stockSymbol.symbol)?.rs20SpreadPct ?? null,
    scanHistory: realScanHistory.map((row) => ({
      sessionDate: row.barDate,
      quality: row.quality,
      rankScore: row.rankScore,
    })),
  });

  // Dữ liệu cũ: nến mới nhất của mã này cũ hơn phiên thị trường gần nhất. Khi đó
  // bảng giá, chỉ báo và vùng mua đều tính trên giá cũ — phải nói rõ đang xem
  // phiên nào (bàn giao §6). F7 KHÔNG còn tự tính khối lượng: phiếu ghi lệnh hỏi
  // server tại đúng giá đang nhập, nên đừng nhắc tới nó trong câu cảnh báo này.
  const lastBarDate = bars.length > 0 ? bars[bars.length - 1].date : null;
  // Cùng phép kiểm với F2: vùng mua, cắt lỗ và `setupId` đều đến từ lần quét, nên
  // lần quét đi sau thị trường là ca nặng hơn — xét trước.
  const scanBehind = scanBehindMarketNotice(
    latestScan.run?.expectedSessionDate ?? null,
    marketSession,
    "Vùng mua, cắt lỗ và hạng thiết lập trên màn này đều lấy từ lần quét đó."
  );
  // Riêng mã này chậm: nến của mã cũ hơn phiên mà CÁC MÃ KHÁC đã có
  // (`equitySession`). So với phiên VNINDEX thì khi cả thị trường trễ, mọi mã
  // đều "chậm" và băng này lặp lại ý của băng độ trễ dùng chung. Chưa có dữ liệu
  // độ trễ thì lùi về phép so cũ với phiên VNINDEX.
  const sessionLag = freshness?.sessionLag ?? null;
  const peerSession = sessionLag?.equitySession
    ? new Date(`${sessionLag.equitySession}T00:00:00.000Z`)
    : marketSession;
  const symbolStale =
    lastBarDate && peerSession && lastBarDate.getTime() < peerSession.getTime()
      ? {
          sessionLabel: fmtSessionDate(lastBarDate),
          consequence: `Thị trường đã có phiên ${fmtSessionDate(
            peerSession
          )} nhưng mã này chưa có nến cho phiên đó. Bảng giá, chỉ báo kỹ thuật và vùng mua bên dưới đều tính trên phiên cũ hơn.`,
        }
      : null;

  return (
    <SymbolScreen
      model={model}
      exchange={stockSymbol.exchange ?? null}
      verdict={verdict.level}
      equityVnd={equityVnd}
      loadError={errors.length > 0 ? errors.join(String.fromCharCode(10)) : null}
      stale={scanBehind}
      symbolStale={symbolStale}
      sessionLag={sessionLag}
    />
  );
}

export default async function SymbolPage({
  params,
}: {
  params: Promise<{ symbol: string }>;
}) {
  const { symbol } = await params;
  const symbolKey = decodeURIComponent(symbol).toUpperCase();

  return (
    <Suspense fallback={<SymbolSkeleton />}>
      <SymbolContent symbolKey={symbolKey} />
    </Suspense>
  );
}
