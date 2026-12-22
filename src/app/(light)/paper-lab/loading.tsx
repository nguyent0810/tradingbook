import "@/styles/light-paper-lab.css";

/** Khung chờ nhẹ của Đấu trường: khối xám đúng vị trí các thẻ. */
export default function PaperLabLoading() {
  const block = (h: number) => <div style={{ height: h, borderRadius: 8, background: "var(--lt-line)" }} />;
  return (
    <div className="lt-page" aria-busy="true" aria-label="Đang tải">
      <div style={{ height: 56, width: "60%", borderRadius: 8, background: "var(--lt-line)" }} />
      {block(48)}
      {block(320)}
      {block(240)}
    </div>
  );
}
