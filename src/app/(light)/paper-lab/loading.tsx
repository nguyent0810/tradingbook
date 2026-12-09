import "@/styles/light-paper-lab.css";

/** Khung chờ nhẹ của Đấu trường: khối xám đúng vị trí các thẻ. */
export default function PaperLabLoading() {
  const block = (h: number) => <div style={{ height: h, borderRadius: 16, background: "#ecece7" }} />;
  return (
    <div className="lt-page" aria-busy="true" aria-label="Đang tải">
      <div style={{ height: 56, width: "60%", borderRadius: 12, background: "#ecece7" }} />
      {block(48)}
      {block(320)}
      {block(240)}
    </div>
  );
}
