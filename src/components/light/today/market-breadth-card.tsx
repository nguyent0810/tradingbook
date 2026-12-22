import type { BreadthContext } from "@/lib/market/breadth-context";
import type { Regime } from "@/lib/research/market-regime";
import { fmtNum, fmtPct, fmtPctSigned, fmtSessionDate, GAP } from "@/lib/format/vn";

const REGIME_TEXT: Record<Regime, { label: string; meaning: string }> = {
  BROAD_ADVANCE: {
    label: "Tăng rộng",
    meaning: "VN-Index trên MA50 và đa số cổ phiếu cũng trên MA50 của chính mình.",
  },
  NARROW_RALLY: {
    label: "Tăng hẹp",
    meaning: "VN-Index trên MA50 nhưng đa số cổ phiếu nằm dưới MA50 của chính mình: chỉ số đang được một số ít mã giữ.",
  },
  RECOVERY_UNDERNEATH: {
    label: "Hồi phục ngầm",
    meaning: "VN-Index dưới MA50 nhưng đa số cổ phiếu đã trên MA50 của chính mình.",
  },
  SYSTEMIC_WEAKNESS: {
    label: "Yếu toàn diện",
    meaning: "VN-Index dưới MA50 và đa số cổ phiếu cũng dưới MA50 của chính mình.",
  },
};

function Stat({ k, v, u }: { k: string; v: string; u?: string }) {
  return (
    <div className="lt-stat">
      <div className="lt-stat__k">{k}</div>
      <div className="lt-stat__v lt-num">{v}</div>
      {u ? <div className="lt-stat__u">{u}</div> : null}
    </div>
  );
}

/**
 * Bối cảnh thị trường đa trục: chỉ số đặt cạnh số đông cổ phiếu. Thẻ này MÔ TẢ
 * hiện trạng, nên chỉ dùng nhãn trung tính (xám) và không tô xanh/đỏ kiểu tín
 * hiệu: chưa có bằng chứng rằng các số này dự báo được lợi suất.
 */
export function MarketBreadthCard({ breadth }: { breadth: BreadthContext | null }) {
  if (!breadth) {
    return (
      <section className="lt-card lt-card--line" aria-labelledby="lt-breadth" data-testid="market-breadth">
        <h2 id="lt-breadth" className="lt-card__title">
          Độ rộng thị trường
        </h2>
        <span className="lt-card__line-note">Chưa có dữ liệu để đo.</span>
      </section>
    );
  }

  const regime = breadth.regime ? REGIME_TEXT[breadth.regime] : null;
  const { index, limitDown } = breadth;
  const ma200Side = index.ma200 == null ? null : index.close >= index.ma200 ? "Trên MA200" : "Dưới MA200";
  const sessionLabel = fmtSessionDate(new Date(`${breadth.sessionDate}T00:00:00.000Z`));
  const floorShare = limitDown.n > 0 ? (limitDown.count / limitDown.n) * 100 : null;

  return (
    <section className="lt-card" aria-labelledby="lt-breadth" data-testid="market-breadth">
      <div className="lt-card__head">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <h2 id="lt-breadth" className="lt-card__title">
            Độ rộng thị trường
          </h2>
          <span className="lt-pill" data-testid="market-breadth-regime">
            {regime ? regime.label : "Chưa đo được"}
          </span>
        </div>
        <span className="lt-card__sub">Phiên {sessionLabel}</span>
      </div>
      <p className="lt-lead">
        {regime
          ? regime.meaning
          : "Chưa xếp được chế độ: cần VN-Index có đủ 50 phiên và ít nhất 100 mã có đủ 50 phiên giá."}
      </p>
      <div className="lt-stats">
        <Stat
          k="Mã trên MA50"
          v={breadth.aboveMa50 ? fmtPct(breadth.aboveMa50.pct, 1) : GAP}
          u={breadth.aboveMa50 ? `trên ${breadth.aboveMa50.n} mã` : "chưa đủ mã"}
        />
        <Stat
          k="Mã trên MA200"
          v={breadth.aboveMa200 ? fmtPct(breadth.aboveMa200.pct, 1) : GAP}
          u={breadth.aboveMa200 ? `trên ${breadth.aboveMa200.n} mã` : "chưa đủ mã"}
        />
        <Stat
          k="Đỉnh / đáy 52 tuần (giá đóng cửa)"
          v={breadth.yearExtremes ? `${breadth.yearExtremes.highs} / ${breadth.yearExtremes.lows}` : GAP}
          u={breadth.yearExtremes ? `trên ${breadth.yearExtremes.n} mã đủ một năm` : "chưa đủ mã"}
        />
        <Stat
          k="VN-Index"
          v={ma200Side ?? GAP}
          u={index.ma200 == null ? "chưa đủ 200 phiên" : `MA200 ${fmtNum(index.ma200, 2)}`}
        />
        {breadth.relative.map((r) => (
          <Stat
            key={r.sessions}
            k={`${r.sessions} phiên: bình quân mã`}
            v={fmtPctSigned(r.equalWeightPct, 1)}
            u={`VN-Index ${fmtPctSigned(r.indexPct, 1)}`}
          />
        ))}
        <Stat
          k="Đóng cửa giá sàn"
          v={limitDown.n > 0 ? `${limitDown.count} mã` : GAP}
          u={floorShare == null ? "chưa rõ sàn niêm yết" : `${fmtPct(floorShare, 1)} của ${limitDown.n} mã đo được`}
        />
        <Stat
          k="Sàn từ 2 phiên liền"
          v={limitDown.n > 0 ? `${limitDown.runOfTwoOrMore} mã` : GAP}
          u={limitDown.n > 0 ? "tính cả phiên này" : "chưa rõ sàn niêm yết"}
        />
      </div>
      <div className="lt-foot">
        Mô tả hiện trạng, chưa có bằng chứng dự báo, không phải chỉ dẫn giao dịch. Tính trên{" "}
        {breadth.tradedN} mã app theo dõi có giao dịch phiên này, không phải toàn thị trường và không gồm
        mã đã huỷ niêm yết. Giá sàn suy từ giá đã điều chỉnh nên có thể lệch ở ngày không hưởng quyền
        {limitDown.unknownBand > 0
          ? `; ${limitDown.unknownBand} mã chưa rõ sàn niêm yết hoặc biên độ nên không tính giá sàn`
          : ""}
        .
      </div>
    </section>
  );
}
