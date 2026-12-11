import type { Metadata } from "next";

export const metadata: Metadata = { title: "Chi tiết mã — TradeLog" };

/** `/symbol` không kèm mã: chỉ chỗ mở chi tiết một mã. */
export default function SymbolIndexPage() {
  return (
    <div className="lt-page">
      <div>
        <div className="lt-head__kicker">Chi tiết mã</div>
        <h1 className="lt-head__title">Chưa chọn mã nào</h1>
      </div>
      <section className="lt-card">
        <p className="lt-lead">
          Gõ mã 3–4 chữ cái vào ô “Tìm mã…” trên thanh đầu trang (trên điện thoại: bấm biểu tượng kính lúp) rồi Enter, hoặc bấm vào một mã ở màn Hôm nay hay Thiết lập.
        </p>
      </section>
    </div>
  );
}
