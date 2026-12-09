/** Khung chờ màn Sổ lệnh: khối xám đúng vị trí các thẻ. */
export function BookSkeleton() {
  const block = (h: number) => <div style={{ height: h, borderRadius: 16, background: "#ecece7" }} />;
  return (
    <div className="lt-page" aria-busy="true" aria-label="Đang tải sổ lệnh">
      <div style={{ height: 56, width: "40%", borderRadius: 12, background: "#ecece7" }} />
      {block(240)}
      {block(140)}
      {block(220)}
    </div>
  );
}
