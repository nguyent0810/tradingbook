import "@/styles/light.css";

/** Khung chờ nhẹ: ba khối xám đúng vị trí các thẻ, không nhấp nháy chữ. */
export default function DashboardLoading() {
  const block = (h: number) => (
    <div style={{ height: h, borderRadius: 8, background: "var(--lt-line)" }} />
  );
  return (
    <div className="lt-page" aria-busy="true" aria-label="Đang tải">
      <div style={{ height: 56, width: "60%", borderRadius: 8, background: "var(--lt-line)" }} />
      {block(260)}
      {block(220)}
      {block(180)}
    </div>
  );
}
