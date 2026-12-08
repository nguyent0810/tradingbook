# Nghiên cứu chuyên sâu: hệ thống hỗ trợ quyết định swing trading cổ phiếu Việt Nam — từng lớp, và áp dụng vào Trading Book

**Ngày:** 2026-12-08 · **Loại:** nghiên cứu thiết kế hệ thống / giáo dục. **Không phải tư vấn đầu tư**, không có khuyến nghị mua/bán mã nào.
**Phạm vi đọc code:** `CONTEXT.md`, `docs/adr/0001–0004`, `docs/trading/replay/*` (các bản verdict), `src/lib/scanner/*`, `src/lib/playbook/gate1-market.ts`, `src/lib/position-sizing.ts`, `src/lib/trades/*`, `src/lib/market/exchange-rules.ts`, `src/lib/dashboard/*`, `src/app/actions/trades.ts`, `prisma/schema.prisma`, `vercel.json`, `.github/workflows/production-bar-import.yml`, `requirements*.txt`, mục lục của `OPENBB_FEASIBILITY_AUDIT.md` và `TRADING-DATA-REMEDIATION-PLAN.md`. Chỉ đọc; không sửa gì.
**Quy ước:** mỗi khẳng định không hiển nhiên có URL ở cuối dòng hoặc ở mục Nguồn (đánh số [S#]). "(thứ cấp)" = nguồn tóm tắt, không phải văn bản gốc. "(chưa xác minh)" = không kiểm chứng được tại thời điểm viết.

---

## 0. Tóm tắt điều hành (≤15 ý)

1. **Hạ tầng thị trường đổi trong 3 tuần tới.** Mọi cổ phiếu niêm yết HNX giao dịch phiên cuối ở HNX ngày **23/12/2026**, sang HOSE từ **28/12/2026** (TT 139/2025/TT-BTC); HOSE đồng thời tách Bảng chính/Bảng tiêu chuẩn [S1][S2]. App đang mã hoá biên độ/bước giá theo sàn (`exchange-rules.ts`: HNX ±10%, bước 100đ) và **phần lớn mã trong DB có `exchange = NULL` → mặc định HOSE**. Đây là rủi ro dữ liệu/logic cụ thể nhất trước mắt.
2. **Nguồn dữ liệu đang ở vùng rủi ro pháp lý và kỹ thuật.** README của vnstock xác nhận các phiên bản trước "thế hệ 6" đã ngừng hoạt động từ 10/11/2026; giấy phép bản cộng đồng chỉ cho dùng cá nhân/nghiên cứu, bản phát hành có hạn dùng 365 ngày (áp dụng 30/11/2026) [S3][S4]. App pin `vnstock==4.0.9` (giấy phép "Personal Use") và chạy production công khai. Chưa xác minh được 4.0.9 có thuộc thế hệ 6 hay không.
3. **Nghiên cứu nội bộ của app đã nghiêm ngặt hơn mức thông thường của retail và cả nhiều quỹ nhỏ**: có tiền đăng ký (preregistration), sửa look-ahead/survivorship, suy luận theo cụm thời gian (quarter-cluster), một bên phản biện độc lập, và đóng nghiên cứu lịch sử (`RESEARCH-CLOSURE-RECORD.md`). Kết luận của chính app là scanner breakout/pullback **không có edge đã chứng minh**: trung vị lệnh −2,47%, 58% dính stop, edge chỉ sống ở pha 2015–2021 khi 87% cổ phiếu tăng (`BASELINE-EDGE-VERDICT.md`, `WHY-2022.md`).
4. **Tài liệu học thuật khớp với kết luận đó.** Bằng chứng momentum ở châu Á/VN yếu và mâu thuẫn: Chui–Titman–Wei (2010) thấy momentum gần như không có ở Đông Á; ở VN có bài tìm thấy momentum 6–9 tháng, có bài lại thấy overreaction/đảo chiều ở 2–3 tháng. Các quy tắc kỹ thuật kiểu breakout gần như luôn mất edge khi kiểm soát data snooping (Sullivan–Timmermann–White 1999; Bajgrowicz–Scaillet 2012). Không có kiểm định peer-review nào cho VCP/breakout ở VN.
5. **Checkpoint N=100 + một nhịp VN-Index giảm >15% là cổng tối thiểu đúng hướng, nhưng thiếu power để chứng minh edge.** Với chiến lược thắng 45%, thắng trung bình 1,8R, edge gộp +0,26R: cần **≈237 lệnh** để có 80% power. Sau phí 0,1R thì cần **≈625 lệnh**, và **≈1.050 lệnh** khi tính design effect 1,68 của cụm thời gian mà chính app đo được. Tại N=100, khoảng tin cậy 95% là **+0,26 ± 0,32R**, vẫn chứa 0. Một chiến lược edge = 0 có **≈11%** xác suất trông như +0,2R/lệnh sau 100 lệnh. N=100 vì vậy chỉ nên là **mốc futility/kiểm tra an toàn, không phải mốc "đã kiểm chứng"**. Bản thân `FORWARD-OOS-PROTOCOL.md` đã tính ra 753 setup và khoảng 10 năm; ADR 0001 nên dùng cùng ngôn ngữ đó.
6. **Có mâu thuẫn nội bộ dễ gây hiểu nhầm nhất.** Dashboard hiện "PHÁN QUYẾT PHIÊN: TRADE MODE", "PHÂN BỔ 50–70%" và "ĐỘ TIN CẬY: CAO" (5 vạch) khi Gate 1 = PASS. Nhưng chính audit của app đánh dấu Gate 1 là `SUSPECT`, vì setup Hạng A ở PASS có kỳ vọng ≈0 (−0,38%, CI chứa 0). Thêm nữa, "độ tin cậy" thực chất chỉ đo **độ tươi dữ liệu**, không đo edge. Đây là chỗ app có thể khiến người dùng coi tín hiệu chưa kiểm chứng là lời khuyên.
7. **Lớp rủi ro của app mạnh hơn thông lệ ở nhiều điểm**: đệm gap một biên độ sàn, cảnh báo sàn liên tiếp 3 phiên, khoá T+2,5, R tính từ mức khớp xấu nhất và sau phí + thuế 0,1%, trần size cứng (ADR 0004), và cảnh báo vị thế >1% ADV. Lỗ hổng còn lại: tổng rủi ro mở (3%) chỉ là cảnh báo; chưa có trần ngành/tương quan; chưa có khoá soft halt/hard cap (ADR 0002 tự ghi "Hiện chưa có khoá này").
8. **Kỷ luật plan chưa được thực thi ở tầng dữ liệu.** `updateTradeStopLoss` cho phép **hạ stop xuống (nới rủi ro)** mà không ghi lịch sử. Không cho stop ≥ giá vào, nên không ghi được trailing stop về hoà vốn. R khi đóng lệnh tính bằng stop **hiện tại**, không phải stop ban đầu. Ba điều này làm sai lệch R-multiple và nhãn `FOLLOWED_PLAN`.
9. **Gap theo biên độ là rủi ro đặc thù VN, và nó hai chiều.** Biên độ ±7/10/15% giới hạn lỗ *mỗi phiên*, nhưng làm giá khám phá chậm và kéo dài chuỗi sàn (Kim–Rhee 1997; Tran 2007 cho VN). Tháng 10/2022 có một phần ba số mã HOSE nằm sàn cùng lúc [S5]. Khi có chuỗi sàn, tương quan giữa các vị thế tiến về 1, nên trần theo ngành/tổng rủi ro quan trọng hơn trần từng lệnh.
10. **Kích thước rủi ro.** Với cách app định cỡ (1% vốn chia cho R ròng + đệm gap), rủi ro *thực tại stop* thường chỉ 0,4–0,5% vốn. Mô phỏng cho thấy ở mức này trần lỗ cứng −15% **hầu như không bị chạm do nhiễu** nếu edge thật ≈0,16R (0,4–1,6% trong 100 lệnh), nhưng bị chạm ở 15–29% số lần nếu edge = 0. Nếu nâng lên 1% thực tại stop, kể cả edge thật cũng chạm −15% khoảng 1/3 số lần. → Giữ nguyên 1% "worst-case", không nâng.
11. **Over-engineering rõ nhất là Paper Lab/Arena**: tác tử, "trận đấu", Hall of Fame, CIO consensus "BUY", PromptExperiment, AgentDnaProfile, Shadow Allocation chạy cron hằng tháng. App đã tự kết luận paper lạc quan hơn thực tế và không phải bằng chứng. Mảng này tiêu tốn bảo trì, đọc giá đã điều chỉnh với mức giá lưu cứng (lỗi re-basing), và dùng ngôn ngữ trò chơi ("CORRECT_BUY", "Hall of Fame") có thể tạo cảm giác "đã thắng".
12. **Ưu tiên vận hành nên chuyển từ "tìm edge" sang "đo quy trình".** Mỗi tuần nên đo tỉ lệ tuân thủ plan, độ lệch khớp so với vùng vào, tổng rủi ro mở, số lần vi phạm, và R ban đầu so với R thực. Tiếp tục ghi prospective tự động, không nhìn kết quả trước mốc futility đã định.
13. **T+0 và bán khống vẫn chưa có.** VSDC nói sớm nhất H2/2027–2028. Thuế 0,1% trên giá trị bán được giữ trong luật thuế TNCN mới (hiệu lực 1/7/2026). FTSE nâng hạng có hiệu lực 21/9/2026, phân kỳ đến 9/2027 [S6][S7][S8]. Dòng vốn ngoại tăng có thể đổi vi cấu trúc. Mọi kết quả từ dữ liệu thời frontier cần coi là có thể đã lỗi thời.
14. **Điều nên dừng xây:** thêm chỉ báo, thêm tier, thêm tác tử, thêm màn hình "phán quyết". **Điều nên xây:** khoá soft halt/hard cap, lịch sử stop bất biến, bảng chuyển đổi sàn ngày 28/12, kiểm tra sức khoẻ nguồn dữ liệu, bộ chỉ số quy trình hằng tuần, và câu chữ "chưa kiểm chứng" ở *mọi* nơi có "phán quyết".

---

## 1. Lớp cơ chế thị trường Việt Nam

### 1.1 Phát hiện

**Sàn và bảng giao dịch**
- Có ba thị trường cổ phiếu: HOSE, HNX (niêm yết) và UPCoM (do HNX vận hành). Hệ thống KRX đi vào hoạt động thứ Hai **05/05/2025**, thay hệ thống của HOSE, HNX và VSDC [S9][S10].
- **Từ 28/12/2026, khoảng 300 mã niêm yết HNX chuyển sang HOSE.** HNX chỉ còn trái phiếu, phái sinh và UPCoM. Giá trị giao dịch ở HNX vốn chỉ ≈5% của HOSE [S1][S11].
- HOSE tách **Bảng chính (Prime, khoảng 131 mã)** và **Bảng tiêu chuẩn** theo quy mô, tình trạng cảnh báo, free-float và sở hữu nước ngoài. Tiêu chí còn chờ UBCK duyệt [S2].
- Biên độ áp cho các mã HNX khi sang HOSE (±7% hay giữ ±10%) **chưa có quyết định chính thức** mà tôi tìm được [S11].

**Phiên giao dịch HOSE (quy chế KRX)** [S12]

| Giờ | Phiên | Lệnh |
|---|---|---|
| 09:00–09:15 | ATO (khớp định kỳ mở cửa) | LO, ATO |
| 09:15–11:30 | Liên tục I | LO, MTL |
| 11:30–13:00 | Nghỉ trưa (không sửa/huỷ) | — |
| 13:00–14:30 | Liên tục II | LO, MTL |
| 14:30–14:45 | ATC (khớp định kỳ đóng cửa) | LO, ATC |
| 09:00–11:30 & 13:00–15:00 | Thoả thuận | — |

- Lệnh ATO/ATC **không còn ưu tiên** hơn lệnh LO mua giá trần/bán giá sàn đã đặt trước.
- MP đổi tên thành MTL; phần chưa khớp chuyển thành LO cách giá khớp cuối một bước giá.
- LO được sửa trong phiên liên tục. Giảm khối lượng thì giữ thứ tự ưu tiên; tăng khối lượng hoặc đổi giá thì mất ưu tiên.
- Không sửa/huỷ lệnh trong ATO/ATC.
- Mã bị hạn chế giao dịch (RES) chỉ khớp định kỳ 15 phút một lần.

**HNX và UPCoM** [S13]
- HNX niêm yết (đến 23/12/2026): không có ATO; liên tục 09:00–11:30 và 13:00–14:30; ATC 14:30–14:45; PLO 14:45–15:00.
- UPCoM: liên tục 09:00–11:30 và 13:00–15:00, không có khớp định kỳ.
- **Giá tham chiếu UPCoM là bình quân gia quyền (VWAP) của phiên trước, không phải giá đóng cửa.**

**Biên độ** [S12][S13]

| Sàn | Biên độ thường | Biên độ đặc biệt |
|---|---|---|
| HOSE | ±7% | ±20% ngày đầu niêm yết, sau tạm ngừng ≥25 phiên, và một số ngày GDKHQ (chia tách, trả cổ tức bằng cổ phiếu quỹ, cổ tức tiền ≥ giá đóng cửa) |
| HNX | ±10% | ±30% |
| UPCoM | ±15% | ±40% |

- Giá trần làm tròn xuống theo bước giá, giá sàn làm tròn lên.
- Nới biên độ, giao dịch xuyên trưa và rút ngắn chu kỳ thanh toán **đang được nghiên cứu, chưa có lộ trình** [S14].

**Bước giá và lô** [S12][S13]
- HOSE: 10đ (<10.000), 50đ (10.000–49.950), 100đ (≥50.000). ETF và CW: 10đ.
- HNX/UPCoM: 100đ.
- Lô chẵn 100 cổ; tối đa 500.000 cổ/lệnh trên HOSE. Lô lẻ 1–99 cổ, nay được khớp cả ở ATO/ATC [S10][S15].
- KRX không đổi lô hay bước giá.

**Thanh toán**
- VSDC thanh toán T+2 bằng bù trừ đa phương. Cổ phiếu mua ngày T về tài khoản **trước 13:00 ngày T+2**, nên bán được từ phiên chiều T+2. Trên thực tế khoá khoảng 2,5 phiên [S16][S17].
- Có sự cố: ngày 27/02/2026 cổ phiếu mua ngày 25/02 không về kịp vì bảo trì KRX [S18]. Rủi ro vận hành này nằm ngoài mô hình.

**T+0 và bán khống**
- Chưa có. Ngày 11/11/2025, Bộ Tài chính yêu cầu triển khai dần vay/cho vay chứng khoán, bán khống có kiểm soát và giao dịch trong ngày trong giai đoạn 2026–2028.
- Ngày 11/06/2026, lãnh đạo VSDC nói khả năng là H2/2027 hoặc 2028 [S19][S20].
- Hệ quả: hệ thống chỉ có thể long-only. Khi thị trường hẹp như 2022–2026, không có cách phòng hộ ngoài việc đứng ngoài.

**Phí và thuế**
- Thuế 0,1% trên giá trị bán được giữ trong Luật Thuế TNCN số 109/2025/QH15 (hiệu lực 01/07/2026). Không có thuế lãi vốn [S8]. Các nguồn chưa thống nhất áp từ kỳ tính thuế nào (chưa xác minh).
- Phí môi giới bình quân ngành ≈0,07%. Một số broker quảng cáo 0% (DNSE); trần pháp lý 0,45% [S21][S22][S23].
- Giá dịch vụ của Sở và VSDC theo TT 83/2024, được sửa bởi TT 125/2026. Mức mới chưa xác minh [S24].

**Margin**
- Tỷ lệ ký quỹ ban đầu tối thiểu 50% (QĐ 87/QĐ-UBCK). Tổng dư nợ margin của công ty chứng khoán ≤200% vốn chủ [S25][S26].
- HOSE công bố danh sách mã không được margin theo quý; quý IV/2026 có 65 mã, lên 70 mã vào ngày 13/11/2026 [S27].
- Dư nợ margin lập kỷ lục khoảng 366–385 nghìn tỷ đồng cuối quý III/2025 [S28].
- Năm 2022 có giải chấp dây chuyền: VN-Index −23,1% trong một tháng; ngày 25/04/2022 giảm −4,95%; tháng 10/2022 một phần ba số mã HOSE nằm sàn [S5][S29].

**Sở hữu nước ngoài**
- NĐ 245/2025 (11/09/2025) bỏ quyền doanh nghiệp tự đặt room thấp hơn mức luật cho phép. Ngân hàng vẫn 30%, một số ngân hàng được 49% theo NĐ 69/2025 [S30][S31].
- Trên KRX, room bị trừ ngay khi lệnh mua được nhập; lệnh vượt room bị từ chối [S12].

**Quyền và điều chỉnh giá**
- Giá tham chiếu ngày GDKHQ = giá đóng cửa trước đó, điều chỉnh theo giá trị quyền: (P − cổ tức tiền)/(1 + tỉ lệ).
- **Không điều chỉnh** khi: phát hành quyền mua có giá ≥ giá đóng cửa, chia cổ phiếu quỹ, ESOP, hoán đổi sáp nhập, phát hành riêng lẻ… [S12][S32].
- SSI FastConnect trả cả `ClosePrice` lẫn `ClosePriceAdjusted`, nhưng không công bố phương pháp điều chỉnh [S33].

**Chỉ số**
- VN30 dùng vốn hoá điều chỉnh free-float, trần 10%/mã và 40%/ngành; xét lại tháng 1 và tháng 7 [S34].
- VN-Index: chưa tìm được tài liệu phương pháp gốc cho biết dùng toàn bộ vốn hoá hay free-float. Factsheet công bố cả hai con số (chưa xác minh) [S35].

**Các nhịp giảm >15% của VN-Index** (dùng để đánh giá điều kiện regime của checkpoint)

| Năm | Diễn biến | Mức giảm |
|---|---|---|
| 2018 | 1.204 (9/4) → 888 (30/10) | ≈ −26–27% |
| 2020 (COVID) | → 659 (24/3) | ≈ −33% |
| 2022 | 1.528–1.536 (1/2022) → 911,9 (15/11) | ≈ −40% |
| 4/2025 (cú sốc thuế quan) | ≈ −17% trong 4 phiên, đóng cửa 1.132,79 ngày 8/4; hồi +6,8% ngày 10/4 | ≈ −17% |

- Nguồn: [S36][S37][S38][S39].
- Đỉnh 1.912 ngày 20/01/2026. Nhịp điều chỉnh tháng 9–11/2026 về khoảng 1.700 là ≈ −10%, **chưa vượt 15%** theo những gì tìm được [S40][S41].

**Thanh khoản**
- HOSE bình quân 2025 ≈ 29,5 nghìn tỷ/phiên (đỉnh tháng 8/2025 là 49,6 nghìn tỷ); tháng 4/2026 ≈ 24,1 nghìn tỷ [S42][S43].
- Nhà đầu tư cá nhân chiếm >80% giá trị giao dịch (VSDC 6/2025), nhiều ước tính 80–90% [S44][S45].
- FTSE: nâng lên Secondary Emerging có hiệu lực 21/09/2026, phân kỳ 10% → 30% → 65% → 100% đến 9/2027. MSCI chưa đưa VN vào danh sách theo dõi (6/2026) [S7][S46][S47].

### 1.2 Hàm ý cho app

| Hạng mục | Hiện trạng trong app | Đánh giá |
|---|---|---|
| Biên độ | `exchange-rules.ts`: HOSE 7 / HNX 10 / UPCOM 15 | **Aligned** cho ngày thường. **Gap:** ngày GDKHQ, ngày đầu niêm yết, ngày giao dịch lại (±20/30/40%) không được mô hình hoá; đệm gap trong những ngày đó bị đánh giá thấp |
| Giá tham chiếu UPCoM | `sessionBand()` dùng close phiên trước | **Gap:** UPCoM tham chiếu theo VWAP, nên vùng vào/sàn/trần của mã UPCoM có thể lệch |
| Bước giá | `tickSizeVnd`: HOSE 10/50/100, HNX/UPCOM 100 | **Aligned**. Đây là file classifier bị đóng băng; sửa nó là tạo phiên bản classifier mới |
| Sàn của mã | `resolveExchange`: NULL → HOSE, có cảnh báo `exchange_assumed` | **Risk:** phần lớn mã có `exchange = NULL`; sau 28/12 mọi mã HNX cũ thành HOSE, mapping lịch sử theo thời điểm sẽ sai nếu chỉ lưu một giá trị hiện tại |
| T+2,5 | `SETTLEMENT_FLOOR_SESSIONS = 2`, `LIMIT_DOWN_RUN_SESSIONS = 3` | **Aligned**, tốt hơn thông lệ. Chưa có trường hợp thanh toán bị trễ do sự cố (hiếm) |
| Phí | `ROUND_TRIP_FEE_FRAC = 0,4%` (0,15%/chiều + thuế 0,1%) | **Aligned/thận trọng.** Phí thực tế của người dùng có thể thấp hơn (0–0,1%), nên cho cấu hình theo broker |
| Margin | ADR 0002: không margin | **Aligned**, mạnh hơn thông lệ retail VN |

---

## 2. Lớp dữ liệu

### 2.1 Phát hiện

**Nguồn dữ liệu chính thức hoặc gần chính thức**

| Nguồn | Mô tả | Hạn chế đã biết |
|---|---|---|
| SSI FastConnect Data | REST, có `DailyOhlc`, `IntradayOhlc` (1 phút), `DailyStockPrice` (có giá điều chỉnh), `IndexComponents`; xác thực bằng ConsumerID/Secret lấy trên iBoard [S33][S48] | Điều kiện, phí, giới hạn tần suất, độ sâu lịch sử: **chưa xác minh** |
| DNSE Lightspeed API | Dữ liệu thị trường qua MQTT/WebSocket [S49] | — |
| FiinGroup (FiinQuant, FiinPro-X) | Sản phẩm trả phí, không công bố giá [S50] | — |
| VNDIRECT | Chỉ có endpoint không tài liệu [S51] | — |
| OpenBB | Không có provider VN chính thức [S52] | Khớp kết luận NO-GO của `OPENBB_FEASIBILITY_AUDIT.md` |

**vnstock**
- README trên GitHub: các phiên bản trước **thế hệ 6 ngừng hoạt động từ 10/11/2026** [S3].
- Giấy phép bản Community chỉ cho cá nhân/học tập/nghiên cứu. Gói trả phí không cấp quyền với dữ liệu bên thứ ba; xây sản phẩm bán quyền truy cập dữ liệu cần thoả thuận bằng văn bản.
- Từ 30/11/2026 mỗi bản phát hành có hạn **365 ngày** (bản beta 30 ngày), sau đó có thể ngừng chạy [S4].
- vnstock và vnai đã rời PyPI từ 9/2026 (app đã xử lý bằng index riêng và pin hash).
- TCBS bị bỏ làm nguồn; KBS là nguồn khuyến nghị; VCI không chạy trên Colab/Kaggle [S53].

**Điều chỉnh giá**
- Không nhà cung cấp nào công bố phương pháp điều chỉnh (cổ tức tiền? quyền mua?). Cần kiểm thử chéo trên chuỗi thật.
- App đã xác định: VCI trả giá **điều chỉnh ngược** cho cả chia tách và cổ tức tiền, còn khối lượng là thô. Hệ quả: giá trị giao dịch bị trộn cơ sở, và các mức giá đã lưu bị lệch sau mỗi lần dữ liệu bị re-base (`TRADING-DATA-REMEDIATION-PLAN.md` §2.3–2.5).

**Survivorship**
- Mã bị huỷ niêm yết HOSE chuyển xuống UPCoM (ví dụ VNE rời HOSE 29/06/2026) [S54][S55].
- Một chuỗi dữ liệu chỉ có mã "đang sống" sẽ mất các mã đó. Lý thuyết: Brown–Goetzmann–Ibbotson–Ross (1992) [S56].

**Lịch nghỉ và lịch thanh toán**
- Tết 2026: HNX nghỉ 16–20/02 [S57]. VSDC công bố lịch không thanh toán riêng [S58].
- Lịch 2027 chưa xác minh.

### 2.2 Hàm ý cho app
- **Aligned/mạnh:**
  - Phiên kỳ vọng lấy theo bar VN-Index cuối cùng, không theo `new Date()` (README).
  - Dùng một nguồn duy nhất, không trộn (`FORWARD-OOS-PROTOCOL.md`: "vnstock:VCI only").
  - Pin hash, chỉ lấy từ index của vendor.
  - Có data quality gate, ngưỡng đặt trước.
- **Risk P0:**
  1. Cần xác nhận `vnstock==4.0.9` vẫn tải được dữ liệu sau 10/11/2026 và biết hạn dùng 365 ngày của bản này. Nếu import âm thầm dừng, recorder prospective sẽ mất phiên. Theo `PROSPECTIVE-REGISTRY-PLAN.md` §6, phiên bị mất không bao giờ lấy lại được.
  2. Giấy phép: app công khai (đăng ký, ToS) + giấy phép "Personal Use" = rủi ro L1/L2 mà `TRADING-DATA-REMEDIATION-PLAN.md` đã nêu nhưng chưa đóng. Cách giảm rủi ro thực tế nhất: giữ app **một người dùng/riêng tư**, hoặc chuyển sang API có hợp đồng (SSI FastConnect gắn với tài khoản của chính người dùng).
- **Gap:**
  - Bảng ánh xạ mã → sàn **theo thời gian** (point-in-time) để chuẩn bị cho ngày 28/12/2026.
  - Giám sát re-basing: so sánh chuỗi mới với chuỗi đã lưu, cảnh báo khi một bước nhảy qua đêm vượt biên độ mà không có sự kiện quyền.
  - Bảng sự kiện quyền riêng, để lưu giá thô và tự điều chỉnh, thay vì phụ thuộc vào nguồn.

---

## 3. Lớp chiến lược — cái gì có bằng chứng

### 3.1 Phát hiện

**Time-series momentum / trend following**
- Mạnh và bền ở cấp **danh mục đa tài sản**:
  - Moskowitz–Ooi–Pedersen (2012), 58 hợp đồng tương lai [S59].
  - Hurst–Ooi–Pedersen (2017): 1880–2016, dương mọi thập kỷ nhưng có drawdown kéo dài ~25% [S60].
- Ở cổ phiếu Mỹ đơn lẻ: Lim–Wang–Yao (2018) thấy TSMOM mạnh [S61].
- Goyal–Jegadeesh (2018) phản biện rằng phần lớn là phơi nhiễm thị trường ròng thay đổi theo thời gian, không phải chọn mã [S61].
- Bản thực hành "mua đỉnh mới + trailing ATR" (Wilcox–Crittenden 2005): kỳ vọng dương nhưng **<7% số lệnh tạo ra toàn bộ lợi nhuận** (bản cập nhật 2025) [S62][S63]. Đây chính là hình dạng mà baseline của app thấy: trung vị âm, đuôi phải cứu kết quả.

**Momentum cắt ngang và RS**
- Jegadeesh–Titman (1993): khoảng 1%/tháng ở Mỹ [S64].
- Thị trường mới nổi:
  - Rouwenhorst (1999): có momentum ở EM [S65].
  - Cakici–Fabozzi–Tan (2013): có ở hầu hết khu vực [S66].
  - Cakici–Tang–Yan (2016): momentum/size thường thất bại ở EM, chỉ value bền [S67].
- **Châu Á:**
  - Chui–Titman–Wei (2010): lợi nhuận momentum tăng theo chỉ số cá nhân chủ nghĩa; Đông Á rất yếu [S68].
  - Hameed–Kusnadi (2002): không có momentum đáng kể ở 6 thị trường Thái Bình Dương [S69].
- Momentum crash: Daniel–Moskowitz (2016) thấy crash xảy ra **sau thị trường giảm và khi biến động cao**, lúc nhóm thua hồi mạnh [S70]. Barroso–Santa-Clara (2015): scale theo biến động gần như xoá crash [S71].
- 52-week-high: George–Hwang (2004), mạnh hơn momentum giá thuần và không đảo chiều [S72].
- Đảo chiều ngắn hạn:
  - Mạnh hơn ở thị trường kém thanh khoản [S73].
  - Ở thị trường cận biên thường **chuyển thành tiếp diễn ngắn hạn** (Zaremba, thứ cấp) [S74].

**Việt Nam cụ thể**

| Bài | Phát hiện |
|---|---|
| Vo & Truong (2018) | Momentum trên HOSE 2007–2015, tốt nhất ở cấu hình hình thành 6 tháng / giữ 9 tháng [S75] |
| Le Quy Duong & Bertrand (2023) | Momentum bị **thước đo overreaction (khối lượng + dấu) hấp thụ**; momentum mất ý nghĩa khi kiểm soát overreaction [S76] |
| Luận án Duong (2022) | Hệ số momentum âm có ý nghĩa từ khoảng tháng thứ 10 [S77] |
| Truong và cộng sự (2023) | 392 mã HOSE 2004–2021: nhóm thua vượt nhóm thắng 1,80% ở tháng 2 và 2,17% ở tháng 3, ủng hộ chiến lược ngược xu hướng [S78] |
| Huang–Liu–Shu (2023, PBFJ) | 21 anomaly, 9 có alpha CAPM; **turnover 12 tháng** giải thích phần lớn anomaly (VN-4) [S79] |
| Tran (2007); Farber–Nguyen–Vuong (2006) | Biên độ ở VN gây trì hoãn khám phá giá, lan truyền biến động và tâm lý bầy đàn [S80][S81]. Một luận văn (không peer-review) thấy ngược lại [S82] |
| Vo & Phan (2017); Bui–Nguyen–Nguyen–Titman (2018); Nguyen & Vo (2024) | Tâm lý bầy đàn rõ trên HOSE, cả lúc tăng lẫn giảm, chịu ảnh hưởng từ thị trường Mỹ [S83][S84][S85] |
| Vo (2017) | Khối ngoại là nhà giao dịch theo phản hồi dương và có khả năng chọn thời điểm [S86] |
| Metghalchi và cộng sự (2013); Hung–Yang–Le (2014) | Quy tắc MA trên chỉ số VN có sức dự báo 2002–2012, mạnh hơn nhiều ở pha có xu hướng [S87][S88]. Không thấy kiểm soát data snooping |
| Nguyen–Sensoy–Vo–von Mettenheim (2020) | Có bất hiệu quả ngắn hạn khai thác được nhưng **dung lượng rất nhỏ** [S89] |
| Thị trường tương tự (Thượng Hải) | Mã chạm trần thu hút chú ý, cá nhân mua ròng hôm sau, cú sốc ~1,3% hồi về trong 10 ngày (Seasholes–Wu 2007) [S90] |

**Breakout, mẫu hình, CANSLIM, VCP**
- Brock–Lakonishok–LeBaron (1992) dương trên DJIA [S91]. Sullivan–Timmermann–White (1999) dùng Reality Check trên khoảng 8.000 quy tắc: có vẻ có ý nghĩa trong mẫu nhưng **mất sức dự báo ngoài mẫu** [S92].
- Park–Irwin (2007): 56/95 nghiên cứu dương, phần lớn có data snooping [S93].
- Bajgrowicz–Scaillet (2012), kiểm soát FDR: nhà đầu tư không thể chọn trước quy tắc tốt nhất, và phí thấp đã đủ xoá hiệu quả [S94].
- CANSLIM: bằng chứng mỏng, phần lớn từ một nhóm tác giả, kiểm định forward chỉ có 8 mã [S95].
- **VCP (Minervini): không có kiểm định peer-review nào.**

**Bộ lọc regime và độ suy giảm**
- Faber (2007), MA 10 tháng: giảm mạnh drawdown, lợi nhuận gần bằng cổ phiếu [S96]. Đây là bộ lọc theo **tháng**, không theo 3 phiên.
- McLean–Pontiff (2016): lợi nhuận anomaly thấp hơn 26% ngoài mẫu và 58% sau khi công bố [S97].
- Harvey–Liu–Zhu (2016): ngưỡng t > 3 [S98].
- Breadth làm bộ lọc regime: không tìm thấy bằng chứng peer-review mạnh, và không có cho VN.

### 3.2 Hàm ý cho app
- Gate 2 của app (breakout ≤10 phiên, pullback ≤4%, vol ×1,2–1,5, stop dưới đáy cấu trúc 1%) là một **quy tắc kỹ thuật cụ thể chưa có bằng chứng tiên nghiệm** ở VN. Tài liệu toàn cầu dự báo đúng điều app đã tìm thấy: dương trong pha tăng rộng (2015–2021), về ~0 hoặc âm sau đó, với kết quả do đuôi phải chi phối.
- Gate 1 (close > MA50 **và** 3 phiên tăng liên tiếp) khác hẳn bộ lọc có bằng chứng: Faber dùng MA dài, theo tháng; Daniel–Moskowitz dùng trạng thái sau giảm + biến động cao. Điều kiện "3 phiên tăng liên tiếp" đòi chỉ số đang **kéo dài** đúng lúc setup pullback cần cổ phiếu **điều chỉnh**. Audit của app đã nghi ngờ đúng chỗ này (`gate1-market.ts`, chú thích SUSPECT).
- `WHY-2022.md` cho thấy chỉ số đi lên trong khi trung vị cổ phiếu giảm. Bộ lọc chỉ đọc chỉ số (vốn hoá) không thấy được điều này. Tài liệu VN về turnover/size gợi ý: nếu có bộ lọc regime thì phải có **thành phần độ rộng/bình quân đều trọng số**. Tuy vậy app đã đánh giá mô hình regime hai trục là "DESCRIPTIVE ONLY", không đủ để dùng ra quyết định. Chỉ nên dùng nó để **hiển thị bối cảnh**, không để cấp phép.
- Đừng tìm thêm tham số. Theo MinBTL (Bailey và cộng sự 2014), với khoảng 5 năm dữ liệu, thử hơn ~45 cấu hình độc lập là gần như chắc chắn tìm được Sharpe trong mẫu ≥1 dù Sharpe thật = 0 [S99]. App đã qua 17 phase khám phá, đúng là đã đến lúc dừng như `RESEARCH-CLOSURE-RECORD.md` quyết định.
- Nếu một ngày muốn thử giả thuyết mới, giả thuyết đó nên có **lý do kinh tế và bằng chứng VN** (ví dụ momentum trung hạn 6 tháng với lọc turnover, hoặc overreaction/contrarian 2–3 tháng). Nó phải được tiền đăng ký và chạy prospective song song, không thay thế giả thuyết hiện tại.

---

## 4. Lớp rủi ro

### 4.1 Phát hiện
- **Fixed fractional / R:** chuẩn thực hành là 0,5–1% vốn mỗi lệnh (Van Tharp). Quy tắc 2%/6% của Elder: ≤2% mỗi lệnh; dừng mở lệnh mới trong tháng khi lỗ tháng + rủi ro mở ≥6% [S100].
- **Kelly** (xấp xỉ liên tục f* ≈ E/E[R²]) với phân phối mẫu (p = 0,45, thắng 1,8R, SD thắng 1,2R): ≈ **9,8%** mỗi 1R trước phí, **6,1%** sau phí.
- Theo Thorp: half-Kelly cho 3/4 tăng trưởng; xác suất có lúc mất một nửa vốn là 1/2 ở full Kelly và 1/8 ở half-Kelly [S101]. MacLean–Thorp–Ziemba: full Kelly có drawdown rất lớn [S102].
- Vì ước lượng edge có khoảng tin cậy chứa 0, mức 0,5–1% tương đương **1/10–1/20 Kelly**, hợp lý. Khi edge chưa được chứng minh, Kelly đúng là 0. Tài khoản học phí của app vì thế là học phí theo đúng nghĩa.
- **Kiểm soát drawdown:** Grossman–Zhou (1993): phơi nhiễm tỷ lệ với phần đệm trên sàn drawdown, tức giảm size khi đang sụt [S103].
- **Tương quan tăng khi sụp đổ:**
  - Longin–Solnik (2001) [S104], Ang–Chen (2002) [S105], Page–Panariello (2018) [S106].
  - Ở VN: tâm lý bầy đàn mạnh, và giải chấp 2022 làm một phần ba số mã nằm sàn cùng lúc.
  - → 5 vị thế 1% không phải là 5 rủi ro độc lập. Trong tình huống xấu, đó là một rủi ro 5% cộng đệm gap.
- **Biên độ và gap:** Kim–Rhee (1997) thấy biên độ làm giá tiếp diễn sang phiên sau [S107]. Stop không khớp được khi mã nằm sàn trắng bên mua, và lỗ thực có thể vượt nhiều lần R.
- **Risk of ruin:** công thức đóng chỉ đúng cho cược 1:1. Với phân phối R nên dùng mô phỏng [S108].

**Mô phỏng của tôi** (20.000 đường, 100 lệnh, phân phối mẫu, trừ 0,1R phí, 10% số lệnh thua bị gap thêm −1R)

| Rủi ro thực tại stop / lệnh | MDD trung vị | MDD p95 | P(MDD ≥15%) nếu edge 0,16R | P(MDD ≥15%) nếu edge = 0 sau phí |
|---|---|---|---|---|
| 0,42% | — | — | 0,4% | 14,8% |
| 0,5% | 6,5% | 12,6% | 1,6% | 28,9% |
| 1% | 12,6% | 23,9% | 33,7% | 83,7% |
| 2% | 24,2% | 42,7% | — | — |

- Chuỗi thua dài nhất trong 100 lệnh: trung vị 7, p95 12. P(chuỗi ≥8) ≈ 30–40%.

### 4.2 Hàm ý cho app
- **Mạnh hơn thông lệ:**
  - `worst-case-risk.ts` định cỡ trên R ròng **+ một biên độ sàn** (đệm gap).
  - `trade-suggestion.ts` cảnh báo `gap_through_stop`, `limit_down_run` (3 phiên) và `settlement_lockup`.
  - Trần size cứng ở server (ADR 0004).
  - Cảnh báo vị thế >1% ADV.
  - Đây là mức cẩn trọng hiếm thấy ở công cụ retail.
- **Hiệu chỉnh:** 1% "worst-case" tương đương khoảng 0,4–0,5% thực tại stop, nên trần −15% của ADR 0002 được hiệu chỉnh hợp lý: hiếm khi đóng tài khoản vì nhiễu nếu kỹ năng có thật. **Không nên nâng `baseRiskPerTradePct`.** Bảng trên cho thấy ở 1% thực tại stop, kể cả kỹ năng thật cũng chạm −15% khoảng 1/3 số lần.
- **Gap:**
  1. **Tổng rủi ro mở 3% chỉ là cảnh báo** (`OPEN_RISK_LIMIT_PCT`, "never cuts the size"). Theo tinh thần ADR 0004 (rèn kỷ luật), nên có trần cứng, ví dụ 4–6% gồm đệm gap.
  2. **Không có trần theo ngành hoặc nhóm tương quan.** Ở VN, ngân hàng, chứng khoán và bất động sản đi cùng nhau khi giải chấp. Đề xuất ≤2 vị thế/ngành, hoặc rủi ro ngành ≤ 1,5× rủi ro mỗi lệnh.
  3. **`liquidityCapPct` mặc định 10% ADV** là quá rộng cho lúc *thoát* khi thị trường xấu (app đã thừa nhận và cảnh báo ở 1%). Nên đặt trần cứng mặc định 1–2% ADV cho tài khoản nhỏ.
  4. **`maxPortfolioExposurePct` 70%** là tỷ trọng, không phải rủi ro. Không sao, miễn là giao diện không gọi nó là "phân bổ khuyến nghị" (xem §6, §9).
  5. **Kịch bản sàn liên tiếp chỉ là cảnh báo**, không vào size. Đó là lựa chọn hợp lý (nếu đưa vào size, gần như mọi lệnh sẽ bằng 0), nhưng nên hiển thị **tổng lỗ danh mục nếu mọi vị thế cùng sàn 3 phiên**, vì đó mới là kịch bản 2022.
  6. **Chưa có khoá soft halt / hard cap / kill switch** (ADR 0002: "Hiện chưa có khoá này"; grep trong `src/` không thấy cài đặt nào).

---

## 5. Lớp thực thi (retail swing ở VN)

### 5.1 Phát hiện
- **ATO/ATC:**
  - Lệnh ATO/ATC không còn ưu tiên hơn LO giá trần/sàn đặt trước [S12].
  - Khớp định kỳ cho một giá duy nhất, phù hợp cho kế hoạch "vào ở giá mở cửa".
  - HNX niêm yết không có ATO (sẽ hết ý nghĩa sau 28/12). UPCoM không có ATO/ATC.
- **Trượt giá:**
  - Một bước giá trên mã 10.000–49.950đ (bước 50đ) tương đương 0,1–0,5% mỗi chiều.
  - Mã <10.000đ thì bước 10đ nhưng spread tương đối và thanh khoản thường kém. App lọc giá ≥10.000đ (`TRADABILITY_MIN_CLOSE_VND`), hợp lý.
  - Trượt giá thực ở mã kém thanh khoản thường lớn hơn bước giá. Nguyen–Sensoy–Vo–von Mettenheim (2020): dung lượng nhỏ [S89].
- **Gap mở cửa:** trường hợp REE 2020-07-24 trong `BASELINE-V2-EXECUTABLE-STOPS.md` minh hoạ chuẩn. Tín hiệu đóng cửa cách stop 3,1%, mở cửa gap xuống còn 0,049% → "286R". Kiểm tra tính khả thi phải chạy **tại giá khớp**, không phải tại giá tín hiệu. App đã sửa điều này.
- **T+2,5:**
  - Không thể cắt lỗ trong 2,5 phiên đầu, nên "stop" của lệnh mới thực chất là **stop tính từ chiều T+2**.
  - Lệnh dừng lỗ tự động phía broker (stop order) là tính năng riêng của từng broker, không phải lệnh của sở. Hiệu lực khi mã nằm sàn là bằng 0.
  - Với trần 23/12 → sàn chuyển 28/12, một vị thế HNX mua ngày 22–23/12 sẽ khoá qua 2 ngày ngừng giao dịch (24–25/12): cần cảnh báo riêng.
- **Thanh khoản lúc thoát:** khi sàn trắng bên mua, thứ tự ưu tiên theo thời gian quyết định ai thoát được. Đặt LO bán giá sàn sớm (từ ATO) là thực hành phổ biến. Tôi không tìm được nghiên cứu định lượng hiệu quả của cách này ở VN (chưa xác minh).

### 5.2 Hàm ý cho app
- **Aligned:**
  - Vùng vào làm tròn bước giá và cắt vào biên độ phiên kế tiếp.
  - R từ đầu trên vùng vào (giá khớp xấu nhất).
  - Kiểm tra stop tại giá vào thay vì giá tín hiệu.
  - `entryLocationVsZone` (IN/ABOVE/BELOW) để đo độ lệch khớp.
- **Gap:**
  - (a) Phí theo broker thực tế của người dùng; hiện cố định 0,15%/chiều.
  - (b) Ghi giá khớp thực và giờ khớp (ATO/liên tục/ATC) để đo trượt giá so với vùng vào. Đây là dữ liệu quý nhất mà tài khoản học phí có thể tạo ra.
  - (c) Cảnh báo lịch: chuyển sàn 23–28/12/2026, Tết, ngày GDKHQ trong 3 phiên tới (biên độ ±20% và gap do điều chỉnh).

---

## 6. Lớp kiểm chứng

### 6.1 Phát hiện (phương pháp)
- **Deflated Sharpe Ratio** (Bailey & López de Prado 2014): điều chỉnh cho số lần thử và phân phối không chuẩn [S109].
- **PBO / CSCV** (Bailey, Borwein, López de Prado, Zhu 2017): xác suất chiến lược chọn trong mẫu rơi xuống dưới trung vị ngoài mẫu [S110].
- **MinBTL** [S99] và **MinTRL** [S111].
- Harvey–Liu (2015): "haircut" Sharpe phi tuyến [S112]. White's Reality Check [S113], Hansen SPA [S114].
- Arnott–Harvey–Markowitz (2019): giao thức backtest gồm lý do kinh tế trước, ghi mọi lần thử, kỷ luật ngoài mẫu [S115].
- Walk-forward chỉ kiểm một đường lịch sử. CPCV có purging/embargo [S116].
- Paper vs live: implementation shortfall (Perold 1988). Ví dụ Value Line: danh mục giấy ~26%/năm so với quỹ thật ~16%/năm [S117].
- Pre-registration: RFS 2020 dùng Registered Reports [S118].
- Sharpe với lợi nhuận tự tương quan bị phóng đại đến ~65% khi annualize (Lo 2002) [S119].

### 6.2 Tính toán cỡ mẫu (tự tính, khớp với kiểm tra độc lập)

Mô hình: p = 0,45; thắng ~ N(1,8R; 1,2R); thua = −1R.

**Kỳ vọng và độ lệch chuẩn**
- E = 0,45·1,8 − 0,55 = **+0,26R**.
- E[R²] = 0,45·(1,8² + 1,2²) + 0,55 = 2,656.
- σ = √(2,656 − 0,0676) = **1,609R**.

**Số lệnh cần** cho kiểm định một phía, α = 0,05, power 80%, theo N = ((1,645 + 0,842)·σ/E)²:

| Edge thật E | N (IID) | N × design effect 1,68 (cụm quý, đo trong `FORWARD-OOS-PROTOCOL.md`) |
|---|---|---|
| 0,26R (gộp) | **237** | ≈398 |
| 0,16R (sau 0,1R phí) | **625** | ≈1.050 |
| 0,10R | 1.600 | ≈2.690 |
| 0,05R | 6.400 | ≈10.750 |

**Tại N = 100**
- SE = 0,161R; khoảng tin cậy 95% = **±0,32R**. Với E = 0,26, CI ≈ [−0,06; +0,58], vẫn chứa 0.
- Power tại N=100: 49% (E = 0,26), 26% (E = 0,16), 15% (E = 0,10).
- Chiến lược edge = 0: P(trung bình mẫu ≥ +0,2R) ≈ **10,7%**. Thử 10 biến thể thì gần như chắc chắn có một cái "trông có edge".
- Chiến lược edge = +0,26R thật: P(trung bình mẫu ≤ 0) là 18,8% sau 30 lệnh, 12,7% sau 50 lệnh, 5,3% sau 100 lệnh. Kết luận "không chạy" sớm cũng không đáng tin.

**SPRT** (H0: μ = 0 so với H1: μ = 0,26; α = 0,05; β = 0,2)
- Chấp nhận "có edge" khi tổng R tích luỹ Sₙ ≥ 27,6 + 0,13n.
- Chấp nhận "không edge" khi Sₙ ≤ −15,5 + 0,13n.
- Số lệnh kỳ vọng khoảng 146 (nếu H1 đúng) hoặc 103 (nếu H0 đúng) [S120].

**Tốc độ tích luỹ:** khoảng 78 setup duy nhất/năm (đo trong `FORWARD-OOS-PROTOCOL.md`), và có lúc chỉ 1 setup Gate 2 hợp lệ trong cả một phiên neo. → N = 100 mất **khoảng 1,3 năm**. Kiểm định có power cho edge sau phí mất **8–13 năm**.

### 6.3 Đánh giá luật checkpoint N=100 + VN-Index giảm >15% của app

| Khía cạnh | Đánh giá |
|---|---|
| Đòi điều kiện regime (một nhịp giảm >15%) | **Đúng và hiếm thấy.** Ở VN, hệ breakout sống ở pha tăng rồi chết ở pha giải chấp (2018, 2022). Một nhịp >15% xảy ra khoảng 2–3 năm một lần (2018, 2020, 2022, 4/2025), nên điều kiện này thực tế |
| Chỉ một nhịp giảm | Chưa đủ: Hurst–Ooi–Pedersen và kinh nghiệm 2022–2026 cho thấy cái giết hệ long-only ở VN là **thị trường hẹp kéo dài** (chỉ số tăng, trung vị cổ phiếu giảm), không chỉ cú sập. Nên thêm điều kiện "mẫu có ít nhất một giai đoạn ≥6 tháng mà trung vị cổ phiếu giảm" |
| N = 100 làm mốc "edge sau phí" | **Thiếu power.** Ở N = 100 chỉ phát hiện được edge ≳0,45R (sau design effect) với power 80%. Một kết quả dương ở N = 100 có xác suất đáng kể là may mắn |
| Hai giả thuyết khác nhau | ADR 0001 nói "tín hiệu app có edge sau chi phí", còn registry đang đo **FEASIBLE so với NOT_FEASIBLE_NOISE ở T+5**. Đó là chênh lệch giữa hai nhóm, không phải edge tuyệt đối. `FORWARD-OOS-PROTOCOL.md` lại có F1 = P(continuation) so với 33,3%. Ba câu hỏi, ba N |
| Prospective là bằng chứng duy nhất | **Mạnh hơn thực hành phổ biến.** Đây là pre-registration đúng nghĩa: hash blob classifier, tệp append-only, `entryHash`, ranh giới thời gian bất biến |

**Đề xuất diễn đạt lại:** "N = 100 + một nhịp giảm >15%" là **checkpoint an toàn/futility**. Ở mốc này chỉ có thể kết luận: (a) dừng vì rõ ràng thua (cận trên CI < 0), hoặc (b) tiếp tục. Không có kết luận "đã kiểm chứng" nào trước khi đạt N theo bảng power, hoặc trước khi SPRT/CUSUM vượt biên đã đăng ký trước.

---

## 7. Lớp hành vi và kỷ luật

### 7.1 Phát hiện
- **Disposition effect** (Shefrin–Statman 1985; Odean 1998): bán lãi sớm, giữ lỗ lâu [S121][S122].
- **Giao dịch nhiều thì thua:** nhóm turnover cao nhất 11,4%/năm so với thị trường 17,9% (Barber–Odean 2000) [S123]. Nam giao dịch nhiều hơn 45% [S124].
- **Day trader:**
  - Đài Loan: <1% day trader có lợi nhuận dương bền vững sau phí [S125].
  - Brazil: 97% người day trade ≥300 ngày thua lỗ, không có dấu hiệu học được [S126].
- **House money / gỡ hoà** (Thaler–Johnson 1990) [S127].
- **"Tilt" ở cả dân chuyên:** trader CBOT lỗ buổi sáng thì tăng rủi ro buổi chiều khoảng 15–16% (Coval–Shumway 2005) [S128].
- Phản ứng cảm xúc mạnh với cả lãi lẫn lỗ đi kèm P&L tệ hơn (Lo–Repin–Steenbarger 2005) [S129].
- **Cam kết trước:** người ta tự ràng buộc được, nhưng hạn tự đặt kém hiệu quả hơn hạn **bên ngoài áp đặt** (Ariely–Wertenbroch 2002; một phần replication thất bại) [S130]. → Khoá do hệ thống thực thi tốt hơn lời hứa.
- **Checklist:** WHO Surgical Safety Checklist giảm tử vong 1,5% → 0,8% (nghiên cứu trước/sau) [S131].
- **Thực hành chuyên nghiệp:**
  - Prop firm áp **giới hạn lỗ ngày cứng**, ví dụ FTMO 5% lỗ ngày theo equity gồm lỗ chưa chốt, và 10% tổng. Chạm là tự động trượt [S132].
  - Steenbarger: phiếu điểm quy trình hằng ngày, mục tiêu tuần, tổng kết năm [S133].
  - Douglas: tư duy xác suất [S134].
- **VN:** >80% giá trị giao dịch là cá nhân; tâm lý bầy đàn mạnh (§3). Môi trường này khuếch đại FOMO khi mã chạy trần và hoảng loạn khi giải chấp.

### 7.2 Hàm ý cho app
- **Mạnh hơn thông lệ:**
  - Plan chốt trước ATO.
  - Phân loại `FOLLOWED_PLAN` / `EMOTIONAL_EXIT` / `RULE_VIOLATION`.
  - Tài khoản học phí tách riêng, kết quả không được dùng làm bằng chứng.
  - Tiêu chí tăng vốn (≥30 lệnh, ≥80% `FOLLOWED_PLAN`, kỳ vọng > 0) có điều kiện tuân thủ.
  - Kill switch thủ công phải ghi lý do.
  - Đây là đúng cấu trúc mà tài liệu hành vi khuyến nghị.
- **Gap (thực thi):**
  1. `updateTradeStopLoss` cho **hạ stop** (nới rủi ro) không giới hạn, không ghi lịch sử, không bắt chọn lý do. Nới stop là hành vi disposition kinh điển. Đề xuất:
     - stop chỉ được nâng; hạ stop phải gắn cờ `RULE_VIOLATION` tự động và lưu bảng `TradeStopChange` (append-only);
     - cho phép stop ≥ giá vào (trailing về hoà vốn/lãi), đặt tên rõ là "stop bảo vệ lãi".
  2. **R-multiple khi đóng lệnh dùng `trade.stopLoss` hiện tại.** Phải dùng **stop ban đầu** (từ `suggestionSnapshot` hoặc trường `initialStopLoss` bất biến). Nếu không, nới stop làm lỗ trông nhỏ hơn tính theo R.
  3. `exitDiscipline` là tuỳ chọn (`|| null`) và tự khai. Nên bắt buộc, và tự suy ra một phần: stop bị hạ → vi phạm; thoát dưới stop ban đầu mà không phải do gap → vi phạm; vào ngoài vùng → `ABOVE_ZONE`.
  4. **Soft halt tự động** (chưa có). Gợi ý ngưỡng, khai báo trước và ghi vào ADR:
     - drawdown tài khoản −8%; hoặc
     - lỗ tuần −3%; hoặc
     - 5 lệnh thua liên tiếp; hoặc
     - 2 lần `RULE_VIOLATION` trong 10 lệnh
     - → khoá mở lệnh mới cho tới khi có bản review có ghi chép.
     - Ở 0,4–0,5% rủi ro mỗi lệnh, chuỗi 7 lệnh thua là trung vị trong 100 lệnh. Vì vậy ngưỡng chuỗi thua chỉ nên **khoá để review**, không phải dấu hiệu chiến lược hỏng.
  5. `real-usage-protocol.md` nói "tin performance hints sau 10 lệnh mỗi pattern; so sánh sau 30". Theo §6 đây là quá ít để tin bất cứ điều gì về edge. Chỉ dùng các con số đó để **phát hiện lỗi quy trình**, không phải để đánh giá setup.

---

## 8. Lớp vận hành

### 8.1 Phát hiện
- **Giám sát chiến lược:**
  - CUSUM là thủ tục phát hiện suy giảm nhanh nhất với cùng tỉ lệ báo động giả (Philips–Yashchin–Stein 2003). Ví dụ: phát hiện hiệu suất ngang benchmark sau khoảng 40 tháng [S135].
  - SPRT cho kiểm định kết thúc sớm [S120].
- **Tiêu chí dừng:** không có ngưỡng chuẩn peer-review. Thực hành phổ biến là so drawdown thực với phân phối mô phỏng (Monte Carlo/bootstrap khối), giảm size ở p95 và dừng ở p99 [S136][S137].
- **Suy giảm alpha:** McLean–Pontiff (2016) [S97]. Thay đổi cấu trúc thị trường (KRX, FTSE, chuyển sàn, có thể cả T+0 năm 2027–2028) là lý do để coi edge lịch sử là có hạn dùng.
- **Nhịp review:** phiếu điểm ngày, review tuần, tổng kết theo hạng mục hằng năm (Steenbarger) [S133][S138].

### 8.2 Nhịp vận hành đề xuất (khớp với app hiện có)

**Hằng ngày, sau 16:30, sau khi bar import (16:17 ICT) và scan xong**
1. Kiểm tra sức khoẻ dữ liệu: phiên mới nhất = phiên VN-Index; không có re-basing bất thường; recorder prospective đã ghi. Nếu sai thì **không lập plan**.
2. Đọc bối cảnh (Gate 1, độ rộng), **không đọc như "phán quyết"**.
3. Với mỗi gợi ý: đọc rủi ro (gap, sàn liên tiếp, T+2,5, thanh khoản), quyết định có/không. Chốt plan trước 09:00 (entry, stop ban đầu, size ≤ trần, lý do).
4. Cuối phiên: health checkpoint cho mọi vị thế mở (đã có trong `real-usage-protocol.md`).

**Hằng tuần (cuối tuần)**
- Phiếu điểm quy trình: % `FOLLOWED_PLAN`, số `RULE_VIOLATION`, số lần stop bị hạ, độ lệch khớp so với vùng vào, tổng rủi ro mở cao nhất, ngưỡng soft halt.
- **Không** tính kỳ vọng hay p-value của tín hiệu app (theo đúng `FORWARD-OOS-PROTOCOL.md`: chỉ đếm).

**Hằng tháng**
- Drawdown tài khoản học phí so với dải Monte Carlo của chính nó.
- Đối chiếu sao kê broker với nhật ký (phí, thuế, giá khớp).
- Kiểm tra giấy phép/hạn dùng của gói dữ liệu.
- Ghi số N prospective và số quý đã qua.

**Hằng quý / nửa năm**
- Kiểm tra mốc futility đã đăng ký (234 setup).
- Rà ADR: có thay đổi luật thị trường nào (biên độ, T+0, chuyển sàn) làm vô hiệu giả định không? Nếu có, **đóng cohort và mở cohort mới có phiên bản**, không trộn.

**Khi nào loại bỏ một tín hiệu**
- Khi chạm biên futility đã đăng ký.
- Khi thị trường thay đổi cấu trúc làm định nghĩa tín hiệu mất nghĩa (ví dụ biên độ đổi từ 7% lên 10% thì đệm gap và stop floor đổi).
- Khi chi phí bảo trì vượt giá trị tham khảo.
- **Không** loại bỏ vì 10–30 lệnh xấu, và không giữ lại vì 10–30 lệnh tốt.

---

## 9. Phân tích khoảng cách của app

Ký hiệu: ✅ aligned · ⚠️ gap · 🔴 risk · 🧱 over-engineered · ⭐ mạnh hơn thông lệ

| # | Lớp | Hạng mục | File | Đánh giá | Ghi chú |
|---|---|---|---|---|---|
| 1 | Cơ chế | Biên độ/bước giá/lô theo sàn | `src/lib/market/exchange-rules.ts`, `src/lib/scanner/stop-feasibility.ts` | ✅ | Đúng với quy chế KRX ngày thường |
| 2 | Cơ chế | Biên độ đặc biệt (GDKHQ, niêm yết mới, giao dịch lại) | như trên | ⚠️ | Không mô hình hoá |
| 3 | Cơ chế | Tham chiếu UPCoM = VWAP | `sessionBand()` | ⚠️ | Đang dùng close |
| 4 | Cơ chế | Chuyển HNX → HOSE ngày 28/12/2026 | `StockSymbol.exchange` (đa số NULL) | 🔴 | Cần ánh xạ sàn theo thời gian, cảnh báo khoá 24–25/12 |
| 5 | Cơ chế | T+2,5, chuỗi sàn, đệm gap | `src/lib/trades/trade-suggestion.ts`, `worst-case-risk.ts` | ⭐ | |
| 6 | Dữ liệu | Pin vnstock, chỉ lấy từ index vendor, hash | `requirements-vnstock.txt` | ✅ | |
| 7 | Dữ liệu | vnstock thế hệ 6 / hạn dùng 365 ngày / giấy phép | như trên, `TRADING-DATA-REMEDIATION-PLAN.md` | 🔴 | Chưa xác minh 4.0.9 còn chạy; L1/L2 chưa đóng |
| 8 | Dữ liệu | Giá điều chỉnh với mức giá lưu cứng | `persist-watch-health.ts`, các bảng `SetupCandidate`/`Trade`/`Paper*` | 🔴 | Đã được tài liệu hoá, chưa sửa hết |
| 9 | Dữ liệu | Survivorship ở tầng dữ liệu | `BASELINE-EDGE-VERDICT.md` §5 | ⚠️ | Code đã point-in-time; dữ liệu mã huỷ niêm yết vẫn thiếu |
| 10 | Chiến lược | Gate 2 breakout/pullback | `src/lib/scanner/gate2/*` | ⚠️ | Không có bằng chứng tiên nghiệm ở VN; app đã tự kết luận NO-GO, nhất quán |
| 11 | Chiến lược | Gate 1 (MA50 + 3 phiên tăng) | `src/lib/playbook/gate1-market.ts` | 🔴 | Được gắn SUSPECT nhưng vẫn điều khiển "TRADE MODE / 50–70%" và ẩn Hạng B |
| 12 | Chiến lược | Đóng nghiên cứu lịch sử, chỉ chấp nhận prospective | `RESEARCH-CLOSURE-RECORD.md`, `PROSPECTIVE-REGISTRY-PLAN.md` | ⭐ | |
| 13 | Rủi ro | Size theo R ròng + đệm gap, trần cứng | `position-sizing.ts`, ADR 0004 | ⭐ | |
| 14 | Rủi ro | Tổng rủi ro mở chỉ cảnh báo 3% | `OPEN_RISK_LIMIT_PCT` | ⚠️ | Nên là trần cứng |
| 15 | Rủi ro | Trần ngành/tương quan | — | ⚠️ | Không có |
| 16 | Rủi ro | `liquidityCapPct` mặc định 10% ADV | `POSITION_SIZING_DEFAULTS` | ⚠️ | Quá rộng lúc thoát; cảnh báo 1% đã có |
| 17 | Rủi ro | Soft halt / hard cap / kill switch | ADR 0002 (chưa cài) | 🔴 | Trong `src/` không có cài đặt nào |
| 18 | Thực thi | Vùng vào snap tick + clip band; R từ khớp xấu nhất | `trade-suggestion.ts` | ⭐ | |
| 19 | Thực thi | Phí theo broker thực, giờ khớp/kiểu lệnh | `Trade.fees` | ⚠️ | Chưa đo trượt giá theo phiên |
| 20 | Kiểm chứng | Checkpoint N=100 + nhịp giảm >15% | ADR 0001, `trade-suggestion.ts` (`CHECKPOINT_N`) | ⚠️ | Đúng hướng, thiếu power; nên gọi là mốc futility/an toàn |
| 21 | Kiểm chứng | Giao thức forward OOS 753 setup / ~10 năm, cụm quý | `FORWARD-OOS-PROTOCOL.md` | ⭐ | Thiết kế power đúng; mâu thuẫn ngôn ngữ với "N/100" trên giao diện |
| 22 | Hành vi | Plan trước phiên, phân loại tuân thủ, tài khoản học phí | `CONTEXT.md`, ADR 0002 | ⭐ | |
| 23 | Hành vi | Hạ stop tự do, không lịch sử; R dùng stop hiện tại | `src/app/actions/trades.ts` (`updateTradeStopLoss`, `closeTrade`) | 🔴 | Làm sai R và nhãn tuân thủ |
| 24 | Hành vi | Không cho stop ≥ giá vào | như trên | ⚠️ | Chặn trailing stop hợp lệ |
| 25 | Hành vi | `exitDiscipline` tuỳ chọn, tự khai | như trên | ⚠️ | |
| 26 | Hành vi | Ngưỡng "10 lệnh/pattern" trong protocol | `docs/trading/real-usage-protocol.md` | ⚠️ | Quá thấp so với §6 |
| 27 | Vận hành | Cron import → scan → recorder | `.github/workflows/*`, `vercel.json` | ✅ | GitHub cron có lúc trễ 7 giờ; đã dời giờ |
| 28 | Vận hành | Paper Lab / Arena / Hall of Fame / CIO / PromptExperiment / Shadow Allocation hằng tháng | `src/lib/lab/*`, `src/lib/paper-lab/*`, `prisma/schema.prisma` (~40 model) | 🧱 | Không tạo bằng chứng, có lỗi re-basing, ngôn ngữ trò chơi |
| 29 | Hiển thị | "PHÁN QUYẾT PHIÊN / TRADE MODE / PHÂN BỔ 50–70% / ĐỘ TIN CẬY CAO" | `verdict-panel.tsx`, `gate-funnel-copy.ts`, `trading-decision.ts`, `decision-cockpit-dto.ts` | 🔴 | Xem §10 |

---

## 10. Những chỗ app có thể khiến người dùng coi tín hiệu chưa kiểm chứng là lời khuyên

1. **Panel "PHÁN QUYẾT PHIÊN"** (`src/components/dashboard/terminal/verdict-panel.tsx`):
   - Tiêu đề "TRADE MODE" (`gate-funnel-copy.ts`).
   - Ô "PHÂN BỔ" hiển thị "50–70%" (`trading-decision.ts`).
   - "ĐỘ TIN CẬY: CAO" 5 vạch.
   - Nút chính "CHỐT KẾ HOẠCH".
   - Toàn bộ được kích hoạt bởi Gate 1 = PASS, đúng nhánh mà `GATE1-AND-STOP-AUDIT.md` thấy có kỳ vọng ≈0 với Hạng A.
   - Panel **không hiển thị trạng thái "Chưa kiểm chứng"**. Trạng thái đó chỉ nằm ở bảng setups.
2. **"Độ tin cậy"** (`computeConfidenceBand`) chỉ phản ánh độ tươi dữ liệu và Gate 1, không phải bằng chứng. Gợi ý đổi tên thành "Độ tươi dữ liệu", hoặc bỏ hẳn.
3. **Lời văn mệnh lệnh** trong `trading-decision.ts`: "Chỉ được phép vào lệnh nhỏ…", và "allocation: 50–70%". Câu này trái với ADR 0003/F08 (mô tả, không thúc giục). Bộ lọc `BANNED_IMPERATIVE_PATTERNS` chỉ áp cho copy của gợi ý lệnh, không áp cho phán quyết phiên.
4. **Ẩn Hạng B khi Gate 1 = WARNING** ("chỉ các thiết lập Hạng A được hiển thị"), trong khi audit thấy thứ hạng chất lượng chạy ngược ở PASS (B > A). Giao diện truyền đạt một thứ bậc chất lượng mà dữ liệu không ủng hộ.
5. **Paper Lab / Arena:**
   - Verdict "CORRECT_BUY/WRONG_BUY", "Hall of Fame", "CIO consensus BUY", "Shadow Allocation".
   - Đã có băng "MÔ PHỎNG", tốt, nhưng ngôn ngữ "đúng/sai", "vinh danh" và "phân bổ" vẫn tạo cảm giác kỹ năng đã được chứng minh trên dữ liệu mà chính app nói là lạc quan.
6. **"N/100" trên mọi gợi ý** ngụ ý rằng ở 100/100 tín hiệu sẽ "được kiểm chứng". Theo §6, đó chỉ là mốc futility. Nên ghi "100 = mốc xét dừng sớm, chưa phải mốc kiểm chứng".
7. **Mốc chốt 1R/2R/3R** và "R:R" có thể ngầm hứa phân phối lợi nhuận. Baseline cho thấy 58% lệnh dính stop và trung vị −2,5%. Gợi ý thêm một dòng mô tả lịch sử: "Trong replay 2010–2026, 58% setup dạng này chạm SL trước" (mô tả, không dự báo).

---

## 11. Khuyến nghị ưu tiên

### P0 — làm ngay (trước 23/12/2026)
1. **Kiểm tra sống còn của nguồn dữ liệu.**
   - Xác nhận import ngày gần nhất thành công với `vnstock==4.0.9` sau 10/11/2026.
   - Ghi hạn dùng của bản phát hành vào runbook.
   - Thêm cảnh báo nếu phiên VN-Index mới nhất trễ hơn 1 phiên.
   - Quyết định về giấy phép: giữ app riêng tư/một người dùng, **hoặc** chuyển sang API có hợp đồng (SSI FastConnect gắn tài khoản cá nhân). Không dùng vnstock cho bản công khai.
2. **Chuẩn bị chuyển sàn HNX → HOSE.**
   - Bảng `symbol_exchange_history (symbol, exchange, validFrom)`.
   - Điền sàn cho các mã đang NULL.
   - Cảnh báo cho vị thế/plan mua mã HNX ngày 22–23/12 (khoá qua 24–25/12 cộng T+2).
   - Khi có quyết định chính thức về biên độ/bước giá của các mã chuyển sang, cập nhật `exchange-rules` **dưới dạng phiên bản classifier mới**, cohort mới.
3. **Sửa phần hiển thị phán quyết.** Không cần sửa logic Gate 1, vì việc đó cần bằng chứng.
   - Thêm trạng thái "Chưa kiểm chứng (N/100)" vào panel phán quyết.
   - Đổi "ĐỘ TIN CẬY" thành "ĐỘ TƯƠI DỮ LIỆU".
   - Đổi "PHÂN BỔ 50–70%" thành "Trần tỷ trọng theo cài đặt".
   - Bỏ câu mệnh lệnh; áp `BANNED_IMPERATIVE_PATTERNS` cho cả copy phán quyết.
   - Ghi chú cạnh Gate 1: "SUSPECT — PASS chưa cho thấy kỳ vọng dương trong replay".

### P1 — kỷ luật được hệ thống thực thi (1–2 tuần)
4. **Lịch sử stop bất biến:** thêm `initialStopLoss` và bảng append-only `TradeStopChange`. Hạ stop → cờ vi phạm tự động. Cho phép trailing stop ≥ giá vào. R khi đóng = theo **stop ban đầu**.
5. **Cài đặt khoá của ADR 0002:**
   - Hard cap −15% → đóng tài khoản học phí.
   - Soft halt (−8% drawdown, −3% tuần, 5 thua liên tiếp, hoặc 2 vi phạm/10 lệnh) → khoá tạo lệnh tới khi có bản review.
   - Kill switch thủ công kèm lý do.
   - Ngưỡng cụ thể ghi vào một ADR mới *trước* khi bật.
6. **Trần cứng tổng rủi ro mở** (đề xuất 5% gồm đệm gap), **trần theo ngành** (≤2 vị thế/ngành), và hạ `liquidityCapPct` mặc định xuống 2% ADV.
7. **Bắt buộc `exitDiscipline`** và tự suy ra một phần từ dữ liệu (vào ngoài vùng, hạ stop, thoát dưới stop không do gap).

### P2 — đo cái đáng đo (1 tháng)
8. **Phiếu điểm quy trình hằng tuần** trên `/book`: % tuân thủ, vi phạm, trượt giá so với vùng vào (cần lưu giá khớp thực và kiểu lệnh ATO/LO/ATC), tổng rủi ro mở đỉnh, các ngưỡng halt. Đây là thứ tài khoản học phí thực sự có thể chứng minh.
9. **Diễn đạt lại checkpoint.**
   - Sửa ADR 0001 và copy "N/100": N=100 + nhịp >15% là mốc **an toàn/futility**.
   - Kết luận "có edge" chỉ theo giao thức đã đăng ký (`FORWARD-OOS-PROTOCOL.md`: 753 setup / ≥39 quý, hoặc một SPRT/CUSUM được đăng ký trước).
   - Thêm điều kiện "có ≥1 giai đoạn ≥6 tháng thị trường hẹp" vào điều kiện regime.
   - Thống nhất **một** giả thuyết chính cho chữ "kiểm chứng" trên giao diện.
10. **Dải Monte Carlo cho tài khoản học phí:** vẽ drawdown thực so với p50/p95/p99 của mô phỏng với rủi ro hiện tại (bảng §4.1), làm khung đọc cho review tháng.

### P3 — dừng xây / thu gọn
11. **Đóng băng Paper Lab/Arena:** tắt cron `paper-lab-daily`, `lab-analytics-daily`, `shadow-allocation-review`, hoặc ít nhất ẩn khỏi điều hướng chính. Lưu dữ liệu làm lưu trữ. Không xây thêm tác tử, prompt experiment hay Hall of Fame.
12. **Không thêm chỉ báo, tier hay bộ lọc mới**, và không chỉnh tham số Gate 1/Gate 2. Mọi thay đổi là một cohort mới và reset đồng hồ prospective.
13. **Nếu muốn có giả thuyết thứ hai**, chỉ chọn thứ có lý do kinh tế và bằng chứng VN (momentum 6 tháng có lọc turnover/thanh khoản, hoặc overreaction 2–3 tháng). Tiền đăng ký, ghi prospective song song, không hiển thị như tín hiệu cho tới khi qua giao thức.

### Những điều app đã làm tốt hơn thông lệ — nên giữ nguyên
- Prospective + hash classifier + append-only.
- Suy luận theo cụm quý; tự phản biện; đóng nghiên cứu lịch sử.
- R từ giá khớp xấu nhất, sau phí và thuế; đệm gap một biên độ; cảnh báo T+2,5 và chuỗi sàn.
- Tài khoản học phí không margin, trần lỗ cứng, kết quả không tính làm bằng chứng.
- Trần size cứng ở server.
- Phiên kỳ vọng lấy theo bar chỉ số thay vì đồng hồ hệ thống; một nguồn dữ liệu, không trộn.

---

## 12. Câu hỏi mở / chưa xác minh được

1. `vnstock==4.0.9` có thuộc "thế hệ 6" không, và hạn dùng 365 ngày của nó bắt đầu từ khi nào. Cần kiểm tra trực tiếp log import production.
2. Biên độ, bước giá và giá tham chiếu áp cho các mã HNX trong phiên đầu trên HOSE (28/12/2026); danh sách cuối cùng của Bảng chính.
3. VN-Index dùng vốn hoá toàn bộ hay free-float: chưa thấy tài liệu phương pháp gốc.
4. Tỷ lệ ký quỹ duy trì tối thiểu (30%?): QĐ 87/2017 đã bị thay thế chưa.
5. Mức phí giao dịch của Sở/VSDC theo TT 125/2026.
6. Thuế 0,1% theo Luật Thuế TNCN mới áp từ 1/7/2026 hay từ kỳ tính thuế 2026.
7. Điều kiện, phí, giới hạn tần suất và độ sâu lịch sử của SSI FastConnect Data; giá và giới hạn của DNSE API; điều khoản FiinTrade.
8. Cách CafeF/Vietstock/SSI/VCI điều chỉnh cho cổ tức tiền và quyền mua: không có tài liệu, phải kiểm thử trên chuỗi.
9. Có nghiên cứu peer-review nào sau 2013 về lợi nhuận sau khi chạm trần/sàn ở HOSE (±7%) không. Không tìm thấy.
10. Kết quả cụ thể của 52-week-high, momentum và reversal trong Huang–Liu–Shu (2023): chưa đọc được bảng.
11. Lịch nghỉ 2027 của HOSE; thông báo Tết 2026 của chính HOSE (chỉ thấy của HNX).
12. Tỷ trọng thực của nhà đầu tư cá nhân 2026 theo số liệu chính thức.
13. Lộ trình T+0/bán khống: chưa có thông tư nào ban hành trong 2026.
14. Hiệu quả thực tế của việc đặt LO bán giá sàn từ ATO trong chuỗi sàn ở VN.

---

## 13. Nguồn

**Cơ chế thị trường và dữ liệu VN**
- [S1] Chuyển cổ phiếu HNX sang HOSE từ 28/12 — https://thoibaotaichinhvietnam.vn/tu-ngay-28-12-toan-bo-co-phieu-niem-yet-tai-hnx-chuyen-sang-hose-207439.html ; https://www.vietnamplus.vn/2312-ngay-giao-dich-cuoi-cung-cua-cac-co-phieu-tai-hnx-post1139250.vnp
- [S2] Bảng chính HOSE — https://thoibaotaichinhvietnam.vn/hon-130-co-phieu-du-kien-vao-bang-chinh-san-hose-208050.html
- [S3] vnstock README (thế hệ 6, 10/11/2026) — https://github.com/thinh-vu/vnstock
- [S4] Giấy phép vnstock — https://vnstocks.com/onboard/giay-phep-su-dung
- [S5] 1/3 mã HOSE nằm sàn (10/2022) — https://e.vnexpress.net/news/economy/one-third-main-bourse-stocks-hit-floor-prices-4452876.html
- [S6] Lộ trình T+0/bán khống — https://24hmoney.vn/news/khi-nao-trien-khai-t-0-va-ban-khong-c1a2793712.html
- [S7] FTSE nâng hạng — https://e.vnexpress.net/news/business/economy/ftse-russell-upgrades-vietnam-to-emerging-market-status-4948545.html ; https://www.lseg.com/content/dam/ftse-russell/en_us/documents/policy-documents/ftse-faq-document-vietnam-reclassification.pdf ; https://en.baochinhphu.vn/ftse-russell-viet-nam-will-be-upgraded-from-a-frontier-market-to-an-emerging-market-in-september-111260408113219716.htm
- [S8] Thuế 0,1% theo Luật Thuế TNCN mới — https://lsvn.vn/ap-thue-0-1-khi-chuyen-nhuong-tai-san-so-a167076.html ; https://thuvienphapluat.vn/ma-so-thue/phap-luat-thue/tu-172026-chuyen-nhuong-chung-khoan-nop-thue-tncn-bao-nhieu-phan-tram-218598.html
- [S9] KRX đi vào hoạt động 05/05/2025 — https://vietnamnews.vn/economy/1717047/krx-system-officially-goes-live.html
- [S10] Thay đổi của KRX (DNSE) — https://hdsd.dnse.com.vn/master/nhung-thay-doi-quan-trong-cua-he-thong-krx
- [S11] Hơn 300 mã sang HOSE (VCCI) — https://vcci.com.vn/news/hon-300-ma-co-phieu-sap-sang-hose-co-hoi-thanh-khoan-di-cung-bai-toan-tieu-chuan-niem-yet
- [S12] Quy chế giao dịch HOSE (KRX) — https://static2.vietstock.vn/vietstock/2025/4/29/20250429_20250429___hose___quy_dinh_giao_dich_dang_website_hose.pdf
- [S13] Quy định giao dịch HNX/UPCoM (CTS) — https://www.cts.vn/wp-content/uploads/2025/08/KRX_2.Quy-dinh-giao-dich-chung-khoan-tai-HNX.pdf
- [S14] Nghiên cứu giao dịch xuyên trưa, nới biên độ — https://thoibaotaichinhvietnam.vn/chuyen-toan-bo-co-phieu-hnx-sang-hose-trong-nam-2026-nghien-cuu-giao-dich-xuyen-trua-va-noi-bien-do-204943.html
- [S15] Tài liệu KRX của VNDIRECT — https://www.vndirect.com.vn/cmsupload/beta/VNDIRECT-KRX.pdf
- [S16] Thanh toán VSDC — https://vsd.vn/sd/XAz40d2Q-9j569TvBgLQaQ
- [S17] Cổ phiếu về trước 13:00 T+2 — https://fpts.com.vn/customer-service/securities-trading/securities-trading-settlement ; https://e.vnexpress.net/news/economy/stock-market-settlement-to-be-speeded-up-by-4-hours-4501883.html
- [S18] Sự cố thanh toán 27/02/2026 — https://theinvestor.vn/vietnam-securities-depository-is-fixing-the-t2-settlement-error-d18472.html
- [S19] (như S6)
- [S20] VSDC về thời điểm T+0 — https://nguoiquansat.vn/lanh-dao-vsdc-tiet-lo-thoi-diem-trien-khai-t-0-va-ban-khong-297283.html
- [S21] Phí môi giới bình quân — https://www.tinnhanhchungkhoan.vn/khoc-liet-cuoc-dua-thi-phan-moi-gioi-post384687.html
- [S22] DNSE — https://www.dnse.com.vn/
- [S23] Trần phí 0,45% — https://thuonghieucongluan.com.vn/gia-dich-vu-moi-gioi-mua-ban-co-phieu-toi-da-0-45-gia-tri-giao-dich-a156366.html
- [S24] TT 83/2024 và TT 125/2026 — https://english.luatvietnam.vn/chung-khoan/circular-83-2024-tt-btc-prices-of-securities-related-services-to-be-priced-by-the-state-applicable-to-the-vietnam-exchange-377569-d1.html ; https://thuviennhadat.vn/vbpl/thong-tu-125-2026-tt-btc-sua-doi-thong-tu-83-2024-tt-btc-34-2026-tt-btc-722402.html
- [S25] Ký quỹ 50% — https://thuvienphapluat.vn/phap-luat-doanh-nghiep/cau-hoi-thuong-gap/call-margin-la-gi-khi-nao-nha-dau-tu-bi-call-margin-8178.html
- [S26] Dư nợ margin ≤200% vốn chủ — https://www.dnse.com.vn/senses/tin-tuc/do-ap-luc-margin-tren-thi-truong-chung-khoan-35149503
- [S27] Danh sách cắt margin quý IV/2026 — https://doanhnhan.baophapluat.vn/hose-dua-65-ma-chung-khoan-vao-dien-khong-duoc-giao-dich-margin-quy-iv-2026.html ; https://cafef.vn/nhung-co-phieu-nao-dang-bi-cat-margin-tren-hose-188261116101337546.chn
- [S28] Dư nợ margin kỷ lục — https://nhadautu.vn/margin-lap-ky-luc-nhung-chua-cang-d100103.html
- [S29] Thị trường 2022 — https://theinvestor.vn/vietnam-stock-market-up-down-with-many-records-in-2022-d3045.html
- [S30] NĐ 245/2025 — https://theinvestor.vn/vietnam-overhauls-securities-market-rules-to-boost-foreign-investment-d17003.html
- [S31] Room ngân hàng 49% — https://insightplus.bakermckenzie.com/bm/banking-finance_1/vietnam-increasing-foreign-ownership-limits-at-certain-credit-institutions
- [S32] Ví dụ giá điều chỉnh — https://www.finhay.com.vn/tai-sao-chia-co-tuc-xong-gia-co-phieu-lai-bi-giam
- [S33] Đặc tả API SSI FastConnect — https://guide.ssi.com.vn/ssi-products/fastconnect-data/api-specs
- [S34] Bộ quy tắc chỉ số HOSE v4.0 — https://static2.vietstock.vn/vietstock/2024/12/30/20241230_25_12_hose_index_4_0_translation.pdf
- [S35] Factsheet chỉ số HOSE — https://static2.vietstock.vn/vietstock/2026/4/10/form_factsheet_mcindices_vn_t04_2026.pdf
- [S36] 2018 — https://en.vietnamplus.vn/10-outstanding-stock-events-in-2018-post146307.vnp
- [S37] 2020 — https://e.vnexpress.net/news/business/economy/vn-index-loses-for-fourth-consecutive-session-4074238.html
- [S38] 2022 — https://e.vnexpress.net/news/economy/vn-index-plunges-to-near-2-year-low-4533096.html
- [S39] 4/2025 — https://vir.com.vn/stock-market-rebounds-as-us-eases-tariff-stance-for-now-126649.html ; https://e.vnexpress.net/news/business/markets/vn-index-plummets-with-all-blue-chips-in-red-4871492.html
- [S40] Đỉnh 1/2026 — https://vietnamnet.vn/en/vietnam-s-billionaires-see-sharp-losses-as-vn-index-retreats-from-1-900-peak-2485278.html
- [S41] Điều chỉnh 9–11/2026 — https://vietnamnews.vn/economy/1803818/market-faces-short-term-correction-anticipates-november-bottom.html
- [S42] Thanh khoản HOSE 2025 — https://vneconomy.vn/hose-nam-2025-vn-index-chinh-phuc-moc-1784-diem-von-hoa-thi-truong-dat-tren-72-gdp.htm
- [S43] Tháng 4/2026 — https://index.vn/en/news/hose-stock-market-in-april-2026-indices-rise-sharply-as-liquidity-cools
- [S44] Tỷ trọng cá nhân (VSDC) — https://nhandan.vn/chuyen-nghiep-hoa-nha-dau-tu-ca-nhan-truoc-them-nang-hang-post898192.html
- [S45] Tỷ trọng cá nhân (VCCI) — https://vcci.com.vn/en/news/he-luy-tu-ty-le-nha-dau-tu-ca-nhan-qua-lon
- [S46] Phân kỳ FTSE — https://www.nationthailand.com/business/trading-investment/40071291
- [S47] MSCI — https://theinvestor.vn/vietnam-left-off-msci-watch-list-despite-market-reforms-d19394.html
- [S48] SSI sample client — https://guide.ssi.com.vn/ssi-products/fastconnect-data/sample-client-guide
- [S49] DNSE Lightspeed API — https://hdsd.dnse.com.vn/san-pham-dich-vu/lightspeed-api-truoc-krx/iii.-market-data/2.-dac-ta-thong-tin-cac-message/2.1.-moi-truong
- [S50] FiinPro — https://fiinpro.com.vn/news/detail/11466736?lang=en-us
- [S51] VNDIRECT finfo (wrapper cộng đồng) — https://rdrr.io/github/nguyenngocbinh/bml_stocks/src/R/vndirect.R
- [S52] vietfin — https://vietfin.readthedocs.io/en/latest/development/roadmap.html
- [S53] Tài liệu vnstock — https://vnstocks.com/docs/vnstock/bao-cao-tai-chinh
- [S54] Huỷ niêm yết về UPCoM — https://baodautu.vn/huy-niem-yet-tu-nguyen-co-phieu-phai-ve-upcom-d35859.html
- [S55] VNE — https://doanhnhan.baophapluat.vn/hon-90-trieu-co-phieu-vne-roi-san-hose-doanh-nghiep-len-tieng-va-chot-ke-hoach-chuyen-san.html
- [S56] Brown–Goetzmann–Ibbotson–Ross (1992) — https://econpapers.repec.org/RePEc:oup:rfinst:v:5:y:1992:i:4:p:553-80
- [S57] Tết 2026 — https://nhandan.vn/ocop/chung-khoan-nghi-giao-dich-5-ngay-dip-tet-am-lich-nam-2026-post943421.html
- [S58] Lịch VSDC — https://www.vsd.vn/en/ad/190545

**Chiến lược**
- [S59] Moskowitz–Ooi–Pedersen (2012) — https://doi.org/10.1016/j.jfineco.2011.11.003
- [S60] Hurst–Ooi–Pedersen (2017) — https://www.aqr.com/Insights/Research/Journal-Article/A-Century-of-Evidence-on-Trend-Following-Investing
- [S61] Lim–Wang–Yao (2018) — https://econpapers.repec.org/RePEc:eee:jbfina:v:97:y:2018:i:c:p:283-296
- [S62] Wilcox–Crittenden (2005) — https://www.cis.upenn.edu/~mkearns/finread/trend.pdf
- [S63] Cập nhật 2025 (thứ cấp) — https://harbourfrontquant.substack.com/p/does-trend-following-still-work-on
- [S64] Jegadeesh–Titman (1993) — https://doi.org/10.1111/j.1540-6261.1993.tb04702.x
- [S65] Rouwenhorst (1999) — https://econpapers.repec.org/RePEc:bla:jfinan:v:54:y:1999:i:4:p:1439-1464
- [S66] Cakici–Fabozzi–Tan (2013) — https://econpapers.repec.org/RePEc:eee:ememar:v:16:y:2013:i:c:p:46-65
- [S67] Cakici–Tang–Yan (2016) — https://ideas.repec.org/a/eee/jimfin/v69y2016icp179-204.html
- [S68] Chui–Titman–Wei (2010) — https://econpapers.repec.org/RePEc:bla:jfinan:v:65:y:2010:i:1:p:361-392
- [S69] Hameed–Kusnadi (2002) — https://econpapers.repec.org/RePEc:bla:jfnres:v:25:y:2002:i:3:p:383-397
- [S70] Daniel–Moskowitz (2016) — https://www.nber.org/papers/w20439
- [S71] Barroso–Santa-Clara (2015) — https://econpapers.repec.org/RePEc:eee:jfinec:v:116:y:2015:i:1:p:111-120
- [S72] George–Hwang (2004) — https://www.bauer.uh.edu/tgeorge/papers/gh5-paper.pdf
- [S73] Jegadeesh, Luo, Subrahmanyam, Titman (49 nước) — https://business.ucr.edu/media/12011/download
- [S74] Zaremba (thị trường cận biên, thứ cấp) — https://link.springer.com/chapter/10.1057/9781137359070_7
- [S75] Vo & Truong (2018) — https://econpapers.repec.org/RePEc:eee:beexfi:v:17:y:2018:i:c:p:10-15
- [S76] Le Quy Duong & Bertrand (2023) — https://emerald.com/insight/content/doi/10.1108/MF-01-2022-0013/full/html
- [S77] Luận án Duong (2022) — https://theses.fr/2022AIXM0168/document
- [S78] Truong và cộng sự (2023) — https://mdpi.com/2227-7072/11/2/58
- [S79] Huang–Liu–Shu (2023) — https://econpapers.repec.org/RePEc:eee:pacfin:v:82:y:2023:i:c:s0927538x23002470
- [S80] Tran (2007) — https://econpapers.repec.org/RePEc:osf:osfxxx:6ru75
- [S81] Farber–Nguyen–Vuong (2006) — https://ideas.repec.org/p/sol/wpaper/06-005.html
- [S82] Nguyen (2013, luận văn) — https://eprints.nottingham.ac.uk/26807
- [S83] Vo & Phan (2017) — https://econpapers.repec.org/RePEc:eee:beexfi:v:13:y:2017:i:c:p:33-41
- [S84] Bui–Nguyen–Nguyen–Titman (2018) — https://econpapers.repec.org/RePEc:bla:acctfi:v:58:y:2018:i:s1:p:59-81
- [S85] Nguyen & Vo (2024) — https://emerald.com/insight/content/doi/10.1108/JES-01-2023-0031/full/html
- [S86] Vo (2017) — https://econpapers.repec.org/RePEc:eee:finana:v:52:y:2017:i:c:p:88-93
- [S87] Metghalchi và cộng sự (2013) — https://econpapers.repec.org/RePEc:buc:jpredm:v:7:y:2013:i:2:p:11-27
- [S88] Hung–Yang–Le (2014) — https://tehqeeqat.org/downloadpdf/29094
- [S89] Nguyen–Sensoy–Vo–von Mettenheim (2020) — https://repository.bilkent.edu.tr/items/1d288ca2-c64e-40ad-95f0-69d3e9541120
- [S90] Seasholes–Wu (2007) — https://www.bauer.uh.edu/wu/Papers/JEF2007_Attention.pdf
- [S91] Brock–Lakonishok–LeBaron (1992) — https://doi.org/10.1111/j.1540-6261.1992.tb04681.x
- [S92] Sullivan–Timmermann–White (1999) — https://econpapers.repec.org/RePEc:bla:jfinan:v:54:y:1999:i:5:p:1647-1691
- [S93] Park–Irwin (2007) — https://econpapers.repec.org/RePEc:bla:jecsur:v:21:y:2007:i:4:p:786-826
- [S94] Bajgrowicz–Scaillet (2012) — https://econpapers.repec.org/RePEc:eee:jfinec:v:106:y:2012:i:3:p:473-491
- [S95] CANSLIM — https://ideas.repec.org/a/asi/ajemod/v6y2018i3p274-286id320.html ; https://mail.articlegateway.com/index.php/JAF/article/download/5134/4892
- [S96] Faber (2007) — https://papers.ssrn.com/sol3/papers.cfm?abstract_id=962461
- [S97] McLean–Pontiff (2016) — https://econpapers.repec.org/RePEc:bla:jfinan:v:71:y:2016:i:1:p:5-32
- [S98] Harvey–Liu–Zhu (2016) — https://www.nber.org/papers/w20592

**Kiểm chứng, rủi ro, hành vi, vận hành**
- [S99] MinBTL (Bailey và cộng sự 2014) — https://scholarworks.wmich.edu/math_pubs/40/ ; https://www.cxoadvisory.com/big-ideas/insidiousness-of-overfitting-investment-strategies-via-iterative-backtests
- [S100] Quy tắc 2%/6% của Elder (thứ cấp) — https://www.incrediblecharts.com/trading/6_percent_rule.php
- [S101] Thorp, chương về Kelly — https://www.Gwern.net/doc/statistics/decision/2006-thorp.pdf
- [S102] MacLean–Thorp–Ziemba (2010) — https://www.stat.berkeley.edu/~aldous/157/Papers/Good_Bad_Kelly.pdf
- [S103] Grossman–Zhou (1993) — https://econpapers.repec.org/RePEc:bla:mathfi:v:3:y:1993:i:3:p:241-276
- [S104] Longin–Solnik (2001) — https://econpapers.repec.org/RePEc:bla:jfinan:v:56:y:2001:i:2:p:649-676
- [S105] Ang–Chen (2002) — https://a.drupalgsb-test.paas.cc.columbia.edu/faculty/research/asymmetric-correlations-equity-portfolios
- [S106] Page–Panariello (2018) — https://rpc.cfainstitute.org/research/financial-analysts-journal/2018/faj-v74-n3-3
- [S107] Kim–Rhee (1997) — https://econpapers.repec.org/RePEc:bla:jfinan:v:52:y:1997:i:2:p:885-99
- [S108] Risk of ruin — https://en.wikipedia.org/wiki/Risk_of_ruin
- [S109] Deflated Sharpe Ratio — https://papers.ssrn.com/abstract=2460551
- [S110] PBO / CSCV — https://papers.ssrn.com/abstract=2326253
- [S111] MinTRL — https://www.risk.net/journal-risk/2223785/sharpe-ratio-efficient-frontier
- [S112] Harvey–Liu, "Backtesting" — https://people.duke.edu/~charvey/Research/Published_Papers/P120_Backtesting.PDF
- [S113] White's Reality Check — https://econometricsociety.org/publications/econometrica/browse/2000/09/01/reality-check-data-snooping
- [S114] Hansen SPA — https://economics.brown.edu/sites/g/files/dprerj726/files/papers/2003-9_paper.pdf
- [S115] Arnott–Harvey–Markowitz (2019) — https://papers.ssrn.com/abstract=3275654
- [S116] López de Prado, AFML ch. 12 — https://www.oreilly.com/library/view/advances-in-financial/9781119482086/c12.xhtml
- [S117] Implementation shortfall — https://faculty.haas.berkeley.edu/hender/chapter_ELOv5.pdf
- [S118] RFS Registered Reports — https://econpapers.repec.org/RePEc:oup:rfinst:v:33:y:2020:i:3:p:1011-1023.
- [S119] Lo (2002) — https://rpc.cfainstitute.org/research/financial-analysts-journal/2002/the-statistics-of-sharpe-ratios
- [S120] Giám sát tuần tự — https://www.interactivebrokers.com/campus/ibkr-quant-news/why-you-cant-tell-if-your-strategy-stopped-working-statistically-speaking/ ; https://www.mql5.com/en/articles/24470
- [S121] Shefrin–Statman (1985) — https://cir.nii.ac.jp/crid/1360011145247011968
- [S122] Odean (1998) — https://faculty.haas.berkeley.edu/odean/papers/disposition/disposition.html
- [S123] Barber–Odean (2000) — https://faculty.haas.berkeley.edu/odean/papers/returns/Returns.html
- [S124] Barber–Odean (2001) — https://faculty.haas.berkeley.edu/odean/papers/gender/gender.html
- [S125] Barber–Lee–Liu–Odean (2014) — https://econpapers.repec.org/RePEc:eee:finmar:v:18:y:2014:i:c:p:1-24
- [S126] Chague–De-Losso–Giovannetti — https://repositorio.fgv.br/items/e87d04fc-4b4c-4a56-ab5a-1c84c1afde1b
- [S127] Thaler–Johnson (1990) — https://econpapers.repec.org/RePEc:inm:ormnsc:v:36:y:1990:i:6:p:643-660
- [S128] Coval–Shumway (2005) — https://econpapers.repec.org/RePEc:bla:jfinan:v:60:y:2005:i:1:p:1-34
- [S129] Lo–Repin–Steenbarger (2005) — https://www.nber.org/papers/w11243
- [S130] Ariely–Wertenbroch (2002) — https://pubmed.ncbi.nlm.nih.gov/12009041/
- [S131] Haynes, Gawande và cộng sự (2009) — https://pubmed.ncbi.nlm.nih.gov/19144931/
- [S132] FTMO — https://ftmo.com/en/trading-objectives
- [S133] Steenbarger — https://traderfeed.blogspot.com/2008/03/using-trading-journals-to-improve.html ; https://traderfeed.blogspot.com/2014/12/a-process-framework-for-reviewing-2014.html
- [S134] Douglas (thứ cấp) — https://bookmap.com/blog/5-truths-of-trading/
- [S135] Philips–Yashchin–Stein (2003) — https://research.ibm.com/publications/using-statistical-process-control-to-monitor-active-managers
- [S136] Monte Carlo drawdown — https://docs.algotest.in/backtest/monte-carlo-drawdown
- [S137] Conditional Expected Drawdown — https://arxiv.org/pdf/1404.7493
- [S138] SMB Training — https://smbtraining.com/blog/?p=46398

**Tài liệu nội bộ được dẫn chiếu:**
- `docs/trading/replay/BASELINE-EDGE-VERDICT.md`
- `WHY-2022.md`
- `GATE1-AND-STOP-AUDIT.md`
- `BASELINE-V2-EXECUTABLE-STOPS.md`
- `CONTINUATION-DECAY-RESULTS.md`
- `RESEARCH-CLOSURE-RECORD.md`
- `PROSPECTIVE-REGISTRY-PLAN.md`
- `FORWARD-OOS-PROTOCOL.md`
- `MARKET-REGIME-CLASSIFICATION.md`
- `TRADING-DATA-REMEDIATION-PLAN.md`
- `OPENBB_FEASIBILITY_AUDIT.md`
- `docs/trading/real-usage-protocol.md`
