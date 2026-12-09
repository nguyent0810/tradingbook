import "@/styles/light.css";

/** Khung chờ nhẹ của màn Thiết lập: khối xám đúng vị trí các thẻ. */
export default function SetupsLoading() {
  const block = (h: number) => <div style={{ height: h, borderRadius: 16, background: "#ecece7" }} />;
  return (
    <div className="lt-page" aria-busy="true" aria-label="Đang tải">
      <div style={{ height: 56, width: "50%", borderRadius: 12, background: "#ecece7" }} />
      {block(170)}
      {block(320)}
      {block(200)}
    </div>
  );
}
