import "@/styles/light.css";

/** Khung chờ nhẹ: ba khối xám đúng vị trí các thẻ, không nhấp nháy chữ. */
export default function DashboardLoading() {
  const block = (h: number) => (
    <div style={{ height: h, borderRadius: 16, background: "#ecece7" }} />
  );
  return (
    <div className="lt-page" aria-busy="true" aria-label="Đang tải">
      <div style={{ height: 56, width: "60%", borderRadius: 12, background: "#ecece7" }} />
      {block(260)}
      {block(220)}
      {block(180)}
    </div>
  );
}
