# Tìm cơ hội trên thị trường cổ phiếu Việt Nam: hiện trạng TradeLog, bằng chứng thị trường và đề xuất nâng cấp

**Ngày:** 2026-12-22 · **Loại:** nghiên cứu và đề xuất. Không sửa code, không commit.
**Không phải tư vấn đầu tư.** Mọi "tín hiệu", "bộ lọc" trong tài liệu này là tín hiệu nghiên cứu có độ bất định được nêu rõ, không phải lời khuyên mua bán cho bất kỳ ai, và không hứa hẹn lợi nhuận.

**Quy ước:** `[N#]` là tài liệu trong repo mà tôi đã mở; `[W#]` là nguồn web ở mục Nguồn. "(thứ cấp)" là nguồn tóm tắt chứ không phải văn bản gốc. "(chưa xác minh)" là điều tôi không kiểm chứng được.

## Tóm tắt điều hành

1. **App có dữ liệu giá cuối ngày tốt, và gần như không có gì khác.** Nến ngày của VN-Index và khoảng 281 mã là đầy đủ. Dòng tiền khối ngoại đang hỏng từ khi vnstock ngừng xác thực (10/11/2026). Không có báo cáo tài chính, sự kiện quyền, phân ngành chuẩn, thành phần chỉ số, tự doanh hay margin.
2. **Chính app đã chứng minh các tín hiệu chọn mã hiện có không có edge:** scanner breakout/pullback (trung vị lệnh −2,5%), momentum 6 tháng và đỉnh 52 tuần (`NO CANDIDATE`), các bộ lọc thị trường thay thế. Nghiên cứu lịch sử đã đóng; chỉ còn bằng chứng prospective được chấp nhận.
3. **Tài liệu học thuật về Việt Nam khớp với kết luận đó.** Momentum yếu và mâu thuẫn. Thứ có bằng chứng là quy mô, E/P, turnover (mã bị đầu cơ kéo dài có lợi suất thấp hơn; khối lượng tăng bất thường có lợi suất cao hơn) và đảo chiều 2–3 tháng, tất cả đo trên lợi suất gộp, chưa trừ phí, biên độ và T+2,5.
4. **Phần lớn "kinh nghiệm thị trường" là truyền miệng:** đi theo khối ngoại, đi theo tự doanh, mua đuổi giá trần, canh đảo danh mục ETF nội, margin lập đỉnh. Hoặc chưa ai kiểm định, hoặc bằng chứng đi ngược.
5. **Vi cấu trúc quyết định rủi ro nhiều hơn quyết định cơ hội.** Biên độ ±7%, T+2,5, không bán khống, margin kỷ lục (khoảng 14% vốn hoá free-float) tạo ra các nhịp giải chấp theo cụm: năm 2026 đã có ít nhất bốn phiên bán tháo lớn. Lệnh ATC không còn được ưu tiên khi mã nằm sàn.
6. **Chỉ số không còn đại diện cho cổ phiếu điển hình.** Năm 2026 VN-Index giảm khoảng 7% trong khi Smallcap giảm khoảng 23%. Đây là điều app đã thấy ở 2022 và là khoảng mù lớn nhất của giao diện hiện tại, vốn chỉ đọc thị trường qua VN-Index.
7. **Nâng hạng FTSE có lịch rõ** (các đợt 22/03, 21/06, 20/09/2027) nhưng đợt đầu là "tin ra thì bán", và khối ngoại bán ròng kỷ lục cả năm.
8. **Ba việc nên làm trước:**
   - **Bảng bối cảnh thị trường đa trục** (độ rộng, chế độ hai trục, MA200, số mã nằm sàn). Dữ liệu và phần lớn code đã có.
   - **Phiếu thẩm định cơ hội kèm lịch sự kiện** cho mọi mã người dùng cân nhắc: thoát được không, đuôi rủi ro của mã, lịch khoá T+2,5, sự kiện sắp tới, trạng thái margin, tập trung ngành.
   - **Nền dữ liệu:** khôi phục khối ngoại, phân ngành chuẩn, chỉ số phụ, sự kiện quyền.
9. **Không đề xuất thêm tín hiệu mua nào lên giao diện.** Hai giả thuyết mới (sự kiện đảo danh mục; khối lượng bất thường) chỉ nên được tiền đăng ký và ghi sổ prospective, đúng kỷ luật repo đang có.
10. **Một điểm cần kiểm tra ngay:** nguồn web cho thấy VN-Index có thể đã giảm khoảng 15,5% từ đỉnh tháng 5 đến cuối tháng 11/2026. Nếu đúng, điều kiện "một nhịp giảm hơn 15%" của ADR 0001 có thể đã xảy ra. Cần xác nhận bằng dữ liệu của app (mục 3.5).

---

## Phần 1 — App hiện có gì

Mọi khẳng định ở phần này dựa trên file tôi đã mở trong lần làm việc này; tên file ghi cạnh từng ý. Tôi không truy cập được database production, nên số dòng thực tế trong các bảng là chưa xác minh.

### 1.1 Dữ liệu

| Dữ liệu | Có không | Tần suất | Chi tiết và nguồn |
|---|---|---|---|
| Nến ngày VN-Index | Có | Ngày, sau phiên | Bảng `IndexDailyBar` (`prisma/schema.prisma`). 4.158 nến tính đến 2026-12-11 theo `docs/trading/replay/XSECTION-RESULTS.md`. Workflow chỉ nhập `VNINDEX` (`scripts/fetch_vnindex.py`), dù feed hỗ trợ cả VN30, HNX-Index (`scripts/vn_free_bars.py`). |
| Nến ngày cổ phiếu | Có | Ngày, sau phiên | Bảng `StockDailyBar`: OHLCV, giá theo nghìn đồng. Giá **đã điều chỉnh ngược** cho chia tách và cổ tức tiền, khối lượng **thô** (`scripts/vn_free_bars.py`). 732.699 nến trong nghiên cứu ngày 2026-12-11. File `data/active-symbol-keys.json` trong repo có 281 mã đang hoạt động. |
| Nguồn nến | — | — | Từ 10/11/2026 vnstock 4.x ngừng xác thực; app chuyển sang feed biểu đồ miễn phí của VNDirect (`dchart`), dự phòng DNSE/Entrade (`scripts/vn_free_bars.py`, `.github/workflows/production-bar-import.yml`). Các endpoint này không có tài liệu và không có hợp đồng dịch vụ. |
| Dòng tiền khối ngoại theo mã | Có nhưng đang hỏng | Ngày, chỉ ghi tiến | Bảng `ForeignTradeDaily`, chụp `price_board` của VCI qua vnstock, bắt đầu từ migration tháng 6/2026, **không có lịch sử trước đó** (`docs/trading/market-context-phase1a.md`). Workflow ghi rõ bước này "vẫn phụ thuộc vnstock, vốn không còn xác thực", chạy `continue-on-error`. Nhiều khả năng không có dữ liệu mới từ 10/11/2026 (chưa xác minh trên DB). |
| Bối cảnh thị trường | Có | Ngày | `MarketContextDaily`: VN-Index so với MA20/MA50, tỷ lệ khối lượng so với MA20, Gate 1, tổng ròng khối ngoại 1/5/10 phiên. `SymbolMarketContextDaily`: tỷ lệ khối lượng và ròng khối ngoại theo mã. Scanner **không đọc** các bảng này (`market-context-phase1a.md`). |
| Độ rộng thị trường | Một phần | Ngày | Nhận định phiên đếm số mã tăng/giảm/đứng giá (`src/lib/commentary/commentary-input.ts`). Các thước đo sâu hơn (% mã trên MA10/20/50, đỉnh/đáy 52 tuần, chỉ số bình quân đều trọng số) chỉ tồn tại ở code nghiên cứu (`src/lib/research/market-regime.ts`, `docs/trading/replay/MARKET-REGIME-CLASSIFICATION.md`), chưa lên giao diện. |
| Ngành | Không có dữ liệu thật | — | Chỉ có một bảng ánh xạ thủ công, tự ghi là "heuristic map, not production sector data" (`src/lib/dashboard/rs-sector-display.ts`). Trần 2 vị thế mỗi ngành của ADR 0005 đang dựa vào bảng này (`src/lib/trades/risk-caps.ts`); mã chưa có ngành chỉ bị cảnh báo. |
| Sàn của mã | Một phần | — | `StockSymbol.exchange` cho phép NULL. Việc chuyển HNX sang HOSE (phiên HNX cuối 23/12/2026, phiên HOSE đầu 28/12/2026) đã được mã hoá trong `src/lib/market/exchange-rules.ts`. |
| Báo cáo tài chính, KQKD, lịch công bố | Không | — | Không có model nào trong `schema.prisma`. |
| Sự kiện quyền (cổ tức, phát hành) | Không | — | Giá điều chỉnh đến từ nguồn; app không có bảng sự kiện riêng. |
| Thành phần và tỷ trọng chỉ số, danh mục ETF | Không | — | — |
| Giao dịch tự doanh, dư nợ margin, room ngoại, số cổ phiếu lưu hành | Không | — | — |
| Dữ liệu trong phiên, sổ lệnh | Không | — | ADR 0005 ghi rõ app "không có giá trong phiên đủ tin cậy". |
| Mã đã huỷ niêm yết | Thiếu | — | `RESEARCH-CLOSURE-RECORD.md` mục "Known limitations": thiên lệch sống sót chưa được giải quyết ở tầng dữ liệu. |

Lịch chạy: nhập nến lúc 16:17 giờ Việt Nam, thứ Hai đến thứ Sáu, trên GitHub Actions, sau đó gọi quét ngày; Vercel cron quét dự phòng lúc 14:00 UTC (`production-bar-import.yml`, `vercel.json`). Workflow `prospective-recorder.yml` ghi sổ prospective sau mỗi lần nhập thành công.

### 1.2 Tín hiệu và bộ lọc đang có

| Thành phần | Làm gì | File |
|---|---|---|
| Bộ lọc khả năng giao dịch | ≥120 nến, khối lượng bình quân 20 phiên ≥100.000 cổ, giá trị ≥2 tỷ đồng/phiên, giá ≥10.000đ, nến mới nhất khớp phiên VN-Index | `src/lib/scanner/tradability.ts`, `docs/trading/algorithm-map.md` |
| Gate 1 (chế độ thị trường) | PASS khi VN-Index trên MA50 và 3 phiên tăng liên tiếp; FAIL khi dưới MA50 và 3 phiên giảm; còn lại là WARNING | `src/lib/playbook/gate1-market.ts` |
| Gate 2 (mẫu breakout rồi pullback) | Vượt đỉnh 20 phiên trong 10 phiên gần nhất, pullback ≤4%, khối lượng ≥1,2 lần trung vị, stop dưới đáy cấu trúc; chia Hạng A/B; có `rankScore` | `src/lib/scanner/gate2/breakout-pullback.ts` |
| Phán quyết phiên | NO_TRADE / PROBE / NORMAL từ Gate 1 và số setup | `src/lib/scanner/trading-decision.ts` |
| Các làn theo dõi (không tạo setup) | Near-miss, RS near-miss, Fresh breakout audit / Momentum watch, Early entry (có feature flag) | `src/lib/scanner/near-miss-watchlist.ts`, `momentum-watch.ts`, `early-entry/` |
| Sức mạnh tương đối (chẩn đoán) | Chênh lệch lợi suất cổ phiếu trừ VN-Index 20 và 50 phiên; không tham gia pass/fail | `src/lib/scanner/gate2/relative-strength.ts` |
| Gợi ý lệnh | Vùng vào, vùng SL, mốc 1R/2R/3R, size tham khảo, cảnh báo gap, chuỗi sàn, khoá T+2,5 | `src/lib/trades/trade-suggestion.ts`, `CONTEXT.md` |
| Định cỡ và khoá rủi ro | 1% vốn mỗi lệnh gồm đệm gap, trần 20% mỗi mã, 70% tổng, 2% ADV; soft halt −8%, trần cứng −15%, tổng rủi ro mở 5%, tối đa 2 vị thế mỗi ngành; sổ vốn append-only | `src/lib/position-sizing.ts`, `src/lib/risk-locks/`, ADR 0002, 0004, 0005, 0006 |
| Nhận định phiên | Một đoạn văn mỗi phiên, do Claude hoặc luật viết, đầu vào chỉ gồm số: VN-Index, MA, Gate 1, khối ngoại, độ rộng | `src/lib/commentary/` |
| Paper Lab / Arena / Shadow Allocation | Tác tử mô phỏng, xếp hạng, review phân bổ hằng tháng | `src/lib/paper-lab/`, `src/lib/lab/`, `vercel.json` |
| Sổ lệnh và nhật ký | Lệnh thật, lịch sử stop, nhãn tuân thủ, review khi bị khoá | `prisma/schema.prisma` (`Trade`, `TradeStopChange`, `HaltReview`) |

### 1.3 Nghiên cứu đã làm và kết luận ràng buộc đề xuất mới

Đây là phần quan trọng nhất của hiện trạng, vì nó giới hạn những gì được phép đề xuất.

1. **Scanner breakout/pullback không có edge đã chứng minh.** Trung vị lệnh −2,47%, 58% chạm stop, trung bình dương nhờ vài ngoại lệ (`BASELINE-EDGE-VERDICT.md`). Edge chỉ xuất hiện ở 2015–2021 khi 87% cổ phiếu tăng; từ 2022 chỉ số tăng trong khi trung vị cổ phiếu giảm (`WHY-2022.md`).
2. **Momentum 6 tháng và khoảng cách tới đỉnh 52 tuần: `NO CANDIDATE`.** 93 tháng đếm được, cần 96. Kể cả khi đủ dữ liệu, kết quả là không có edge: −0,09%/tháng và +0,26%/tháng so với VN-Index, khoảng tin cậy trùm 0, phụ thuộc năm 2021 và vài mã (`XSECTION-RESULTS.md`, 2026-12-11).
3. **Thay Gate 1 bằng MA200 hay Ichimoku không cải thiện kết quả setup.** Trung vị lệnh vẫn khoảng −3% dưới mọi bộ lọc thị trường. Riêng ở cấp chỉ số, MA200 đổi khoảng 2 điểm phần trăm lợi suất năm lấy mức sụt giảm tối đa còn một nửa (−28% so với −45%), nhưng đó là quan sát trong mẫu (`GATE1-ALTERNATIVES-RESULTS.md`, 2026-12-10).
4. **Mô hình chế độ hai trục (chỉ số × độ rộng) đã được định nghĩa và đóng băng**, tách được "tăng rộng", "tăng hẹp", "hồi phục ngầm", "yếu toàn diện" mà Gate 1 gộp chung (`MARKET-REGIME-CLASSIFICATION.md`). Nó chỉ mang tính mô tả.
5. **Nghiên cứu lịch sử đã đóng** (`RESEARCH-CLOSURE-RECORD.md`, 2026-08-24). Bằng chứng duy nhất còn được chấp nhận là quan sát ghi trước khi kết quả tồn tại. Mọi giả thuyết mới phải có tiền đăng ký riêng và được tính là một lần thử mới.
6. **Không dùng tiền thật theo tín hiệu app trước checkpoint** (ADR 0001); giao dịch thật chỉ diễn ra ở tài khoản học phí, theo phán đoán của người (ADR 0002, 0003).
7. Tài liệu `docs/research/vn-swing-trading-system-deep-research.md` (2026-12-08) đã rà soát bảy lớp của hệ thống. Tài liệu này không lặp lại nó; tôi dẫn chiếu và chỉ bổ sung phần "tìm cơ hội".

Hệ quả cho đề xuất: người dùng đang ra quyết định bằng phán đoán. Vì vậy nâng cấp có giá trị nhất không phải là thêm một "tín hiệu mua", mà là (a) cho người dùng thấy bối cảnh mà chỉ số che khuất, (b) giúp thẩm định một ý tưởng trước khi xuống tiền, và (c) mở các giả thuyết mới theo đúng kỷ luật tiền đăng ký của repo.

---

## Phần 2 — Thị trường Việt Nam: điều gì có bằng chứng

Cách đọc: phần lớn nguồn web được thu thập qua các agent tìm kiếm; nhiều bài tôi chỉ có tóm tắt hoặc abstract. Mỗi ý ghi rõ mức tin cậy. Tôi đã tự mở lại ba nguồn để kiểm chéo (quy tắc chỉ số HOSE tháng 10/2026, thông báo tự doanh của HOSE, abstract của Huang–Liu–Shu). Các trang gốc của HOSE, HNX, VSDC và UBCKNN không mở trực tiếp được; quy định giao dịch dựa trên tài liệu của công ty chứng khoán và báo chí dẫn thông báo của Sở.

### 2.1 Vi cấu trúc định hình chiến lược

| Quy tắc | Hiện trạng (12/2026) | Hệ quả cho người giao dịch swing | Nguồn, mức tin cậy |
|---|---|---|---|
| Biên độ ngày | HOSE ±7%, UPCoM ±15%. Cổ phiếu niêm yết HNX (±10%) chuyển sang HOSE từ 28/12/2026 và áp ±7%, bước giá HOSE; ngày đầu chỉ khớp lệnh lô chẵn, tham chiếu là giá đóng cửa cuối ở HNX | Lỗ mỗi phiên bị chặn nhưng lỗ của cả vị thế thì không: khi mã "trắng bên mua", lệnh cắt lỗ không khớp, lỗ cộng dồn khoảng 7% mỗi phiên. Một tài liệu của DNSE ghi UPCoM ±10%, nhiều khả năng là lỗi slide (chưa xác minh ở quy chế gốc) | [W6][W7][W4], báo chí dẫn thông báo HOSE |
| Thanh toán | T+2 từ 29/08/2022; cổ phiếu về tài khoản trước 13:00 ngày T+2, nên sớm nhất bán được ở phiên chiều T+2 | Mua xong là bị khoá khoảng 2,5 phiên. Stop trong giai đoạn này chỉ là dự định. Điểm vào vì vậy quan trọng hơn ở thị trường T+0 | [W8], thứ cấp |
| T+0, bán khống | Chưa có. Phụ thuộc đối tác bù trừ trung tâm (CCP), mục tiêu mới là quý II/2027; VSDC nói T+0 và bán khống nhiều khả năng nửa cuối 2027–2028 | Chỉ có thể đánh lên. Cách phòng thủ duy nhất là giảm tỷ trọng hoặc đứng ngoài | [W9][W10], thứ cấp |
| Lô, bước giá | Lô chẵn 100 cổ; lô lẻ 1–99 cổ, từ khi có KRX được khớp cả ở ATO/ATC bằng lệnh LO. Bước giá HOSE 10đ / 50đ / 100đ theo dải giá | Với mã 10.000–49.950đ, một bước giá là 0,1–0,5% mỗi chiều; đây là phần chi phí hay bị bỏ quên | [W4][W5], tài liệu CTCK |
| Phiên và lệnh sau KRX (từ 05/05/2025) | HOSE: ATO 9:00–9:15, liên tục 9:15–11:30 và 13:00–14:30, ATC 14:30–14:45. Lệnh ATO/ATC **không còn ưu tiên** trước lệnh LO mua trần / bán sàn đặt sớm, và hiển thị ở mức giá cụ thể. Không sửa, huỷ trong phiên định kỳ. HOSE không có phiên khớp lệnh sau giờ | Khi mã nằm sàn, thứ tự thời gian quyết định ai thoát được; đặt ATC muộn không còn "chen hàng" được | [W4][W5] |
| Margin | Ký quỹ ban đầu ≥50%, duy trì ≥30%; bổ sung trong tối đa 3 ngày làm việc rồi CTCK được bán giải chấp. Không được margin: niêm yết dưới 6 tháng, bị cảnh báo / kiểm soát, kiểm toán không chấp nhận toàn phần, nộp BCTC chậm, có lỗ. UPCoM không được margin. Trần cho vay của một CTCK: 200% vốn chủ, 10% vốn chủ mỗi mã | Danh sách cắt margin hằng quý là một bộ lọc chất lượng công khai và miễn phí. Mã bị cắt margin mất một phần lực cầu | [W3], **văn bản gốc** (QĐ 87/QĐ-UBCK; chưa kiểm tra các sửa đổi sau) |
| Dư nợ margin | Kỷ lục: khoảng 435 nghìn tỷ cuối quý II/2026, 440–460 nghìn tỷ cuối quý III/2026 tuỳ phạm vi thống kê (FiinTrade: 457,5 nghìn tỷ, khoảng 14,2% vốn hoá free-float) | Đòn bẩy toàn thị trường cao làm các nhịp giảm dễ thành giải chấp dây chuyền. Số liệu theo quý, trễ 3–4 tuần, nên chỉ là bối cảnh | [W12], thứ cấp |
| Giải chấp dây chuyền | 11/2022: NVL và PDR nằm sàn ít nhất 13–14 phiên liên tiếp (một nguồn ghi 17), lệnh bán giải chấp không khớp. 4/2025: khoảng −17 đến −18% trong bốn phiên, rồi +6,8% ngày 10/4. 09/03/2026: −115 điểm (khoảng −6,5%), số mã sàn 165 hay 233 tuỳ nguồn. 22/07 và 26/11/2026 có thêm hai nhịp bán tháo | Đây là rủi ro đuôi đặc trưng. Nó đến theo cụm, kéo cả ngành cùng sàn, và đảo chiều cũng rất nhanh | [W13][W14][W15][W16][W17], thứ cấp |
| Room ngoại | NĐ 245/2025 không cho doanh nghiệp tự đặt room thấp hơn luật. Trên KRX, room bị trừ ngay khi lệnh mua được **nhập**. MSCI (6/2026) vẫn nêu room là rào cản chính | Mã hết room không nhận được dòng tiền thụ động của khối ngoại; FTSE sàng lọc theo room còn lại. Mức trần 49% / 30% và phần bù giá khi hết room: chưa xác minh | [W18][W19][W1] |
| Nâng hạng FTSE | Công bố 07/10/2025, hiệu lực 21/09/2026, bốn đợt: 10% (21/09/2026), 20% (22/03/2027), 35% (21/06/2027), 35% (20/09/2027). 27 mã HOSE; tỷ trọng dự kiến trong FTSE Emerging 0,031% ở đợt một, 0,309% khi đủ. Mỗi đợt sau phụ thuộc đánh giá của FTSE | Thực tế là "tin ra thì bán": ngày 21/09/2026 VN-Index giảm, khối ngoại bán ròng; 11 tháng 2026 khối ngoại bán ròng khoảng 133 nghìn tỷ trên HOSE, mức kỷ lục. Dòng thụ động có thật nhưng nhỏ so với lực bán chủ động, và chỉ chạm 27 mã | [W1][W2] **gốc**; dòng tiền thực tế [W20], thứ cấp |
| MSCI | Vẫn là thị trường cận biên, chưa vào danh sách theo dõi (6/2026); cơ hội kế tiếp 6/2027 | Không nên coi nâng hạng MSCI là chất xúc tác gần | [W19] |
| Chi phí | Thuế 0,1% trên giá trị bán, giữ nguyên theo Luật Thuế TNCN 109/2025. Phí môi giới và phí Sở hiện hành: chưa xác minh | Mức 0,4% khứ hồi mà app dùng (`worst-case-risk.ts`) là thận trọng | [W23] |
| Cơ cấu người chơi | Khối ngoại 12–14% giá trị giao dịch HOSE (6 và 11/2026). Phần còn lại chủ yếu là cá nhân trong nước; không có chuỗi số chính thức. 14,67 triệu tài khoản cuối 11/2026 | Thị trường do nhỏ lẻ dẫn dắt: bầy đàn mạnh, luân chuyển theo câu chuyện, phản ứng thái quá là chuyện thường | [W24][W25], thứ cấp |

Hai thay đổi khác đáng ghi: nhà đầu tư tổ chức nước ngoài được mua không cần ký quỹ đủ tiền (TT 68/2024) và đặt lệnh qua môi giới toàn cầu (TT 08/2026) [W21]; hợp đồng tương lai VN100 có từ 10/10/2025 [W22]. Cả hai không đổi cách một tài khoản cá nhân giao dịch.

### 2.2 Động lực lợi nhuận: cái nào có bằng chứng ở Việt Nam

Nguồn neo là Huang, Liu và Shu (2023, *Pacific-Basin Finance Journal*): HOSE và HNX, lợi suất tuần, 7/2008–6/2022, 21 dị thường [W26]. Đây là nghiên cứu tốt nhất hiện có, nhưng lợi suất là gộp, theo trọng số vốn hoá, không trừ phí, không tính biên độ hay khả năng khớp lệnh. Tôi chỉ tự xác nhận được abstract (mô hình VN-3 gồm thị trường, quy mô, E/P; VN-4 thêm nhân tố turnover 12 tháng). **Các con số và dấu bên dưới do agent đọc từ PDF bị mất dấu trừ khi trích xuất, nên cần đối chiếu bảng gốc trước khi dùng.**

| Động lực | Bằng chứng ở Việt Nam | Xếp loại | Ghi chú cho app |
|---|---|---|---|
| Momentum 3–12 tháng | Huang và cộng sự: không có ý nghĩa. Vo & Truong (2018): có ở cấu hình 6/9 tháng, mẫu 2007–2015. Le Quy Duong & Bertrand (2023): biến mất khi kiểm soát phản ứng thái quá [W27][W29] | **Yếu, mâu thuẫn** | Khớp với kết quả `NO CANDIDATE` của chính app |
| Đỉnh 52 tuần | Huang và cộng sự: có ý nghĩa trong phép sắp xếp đơn, mất khi thêm biến kiểm soát | Yếu | App đã thử: +0,26%/tháng, khoảng tin cậy trùm 0 |
| Đảo chiều 2–3 tháng | Truong và cộng sự (2023): nhóm thua vượt nhóm thắng 1,80% ở tháng 2 và 2,17% ở tháng 3; HOSE 2004–2021 [W28] | Có, chất lượng trung bình | Tạp chí MDPI, 10 mã mỗi nhóm, lợi suất gộp. Là giả thuyết còn mở duy nhất mà tài liệu nội bộ đã nhắc |
| Đảo chiều 1 tuần | Có ý nghĩa trong hồi quy Fama–MacBeth, không trong phép sắp xếp | Yếu | Với T+2,5 và phí 0,4%, gần như không khai thác được |
| Quy mô, E/P | Cổ phiếu nhỏ và E/P cao có alpha dương (khoảng 0,3% và 0,2% mỗi tuần, gộp) | Có | Không dùng trực tiếp được: cổ phiếu nhỏ kém thanh khoản, và năm 2026 chỉ số Smallcap giảm khoảng 23% so với −7% của VN-Index [W44]. App chưa có dữ liệu E/P |
| Turnover 12 tháng cao | Lợi suất **thấp hơn**; tác giả đọc là đầu cơ của nhỏ lẻ chứ không phải phần bù thanh khoản | Có (bằng chứng VN mạnh nhất) | Gợi ý một cờ cảnh báo "mã bị đầu cơ kéo dài". Cần số cổ phiếu lưu hành, app chưa có |
| Turnover bất thường 1 tháng | Lợi suất **cao hơn** (tăng khối lượng so với mức thường của chính mã) | Có, một nguồn | Tính được từ dữ liệu app đang có. Tương tự quốc tế: Kaniel và cộng sự (2012), 41 nước [W39] |
| Biến động thấp, beta, MAX (cổ phiếu "xổ số") | Không có ý nghĩa | Không có | Câu "penny luôn bị định giá cao" không được dữ liệu MAX ủng hộ; turnover mới là thước đo hoạt động |
| Hành vi quanh giá trần / sàn | Không có nghiên cứu hiện đại nào ở VN về lợi suất phiên sau khi đóng cửa trần hay sàn. Tran (2007) từ thời biên độ ±5% [W30]. Tương tự Trung Quốc: giá mở cửa hôm sau tiếp diễn rồi đảo chiều dài hạn; nhà đầu tư lớn mua ngày trần và bán hôm sau [W31] | **Chưa kiểm định ở VN** | "Mua đuổi giá trần" là truyền miệng. Với T+2,5, người mua ngày trần không thể bán hôm sau như ở Trung Quốc |
| Dòng tiền khối ngoại | Vo (2017): khối ngoại giao dịch theo phản hồi dương, tức mua sau khi giá tăng. Sở hữu nước ngoài bất thường dự báo lợi suất 1–3 quý nhưng hiệu ứng rất nhỏ [W32] | Đồng thời, không dự báo ngắn hạn | Hiển thị như bối cảnh, không làm bộ lọc. Năm 2026 khối ngoại bán ròng kỷ lục trong khi chỉ số có lúc lập đỉnh |
| Tự doanh CTCK | Không tìm thấy nghiên cứu nào | Không có bằng chứng | HOSE có công bố thống kê tự doanh hằng ngày dạng file đính kèm (tôi xác nhận thông báo ngày 28/04/2025 [W48]); một agent báo tin HOSE ngừng công bố riêng từ 3/2022, mâu thuẫn với thông báo này (chưa xác minh hiện trạng) |
| Trôi giá sau công bố KQKD | Mỏng: một nghiên cứu sự kiện 160 doanh nghiệp 2010–2015 thấy lợi suất bất thường kéo dài tới khoảng ngày +4. Không có nghiên cứu sắp xếp theo bất ngờ lợi nhuận | Mỏng, cùng chiều với phản ứng chậm | Hạn công bố BCTC quý: 20 ngày sau quý, 30 ngày với công ty mẹ; phải giải trình khi lợi nhuận đổi ≥10% (TT 96/2020, Điều 14, **văn bản gốc**; chưa kiểm tra sửa đổi 2024–2026) [W33] |
| Đảo danh mục chỉ số và ETF | Vo & Dang (2016): mã được thêm vào FTSE Vietnam / VNM ETF có lợi suất bất thường dương trước và sau công bố; mã bị loại giảm tới ngày hiệu lực rồi hồi. Mẫu 2008–2015, tạp chí trong nước [W34]. VN30, VNDiamond, VNFinLead: **không có nghiên cứu học thuật**, không tìm thấy backtest nào của CTCK | Có nhưng cũ; ETF nội chưa kiểm định | Lịch đã đổi: theo Quyết định 67/QĐ-HĐTV (12/12/2025), HOSE công bố rổ vào **thứ Hai đầu tiên** và áp dụng từ **thứ Hai thứ ba** của tháng 2, 5, 8, 11 [W35] (tôi đã mở lại nguồn; bài không nêu tên VNDiamond và VNFinLead nên chưa chắc hai chỉ số này theo lịch mới). FTSE Vietnam và MarketVector xét hằng quý |
| Độ rộng thị trường, luân chuyển ngành | Không có bằng chứng ở VN. Quốc tế: Zaremba và cộng sự (2021) thấy độ rộng dự báo lợi suất thị trường và ngành, mạnh hơn ở nơi khó kinh doanh chênh lệch giá [W38] | Chưa kiểm định ở VN | Dùng để mô tả, chưa đủ để ra quyết định |
| Bầy đàn, hiệu ứng ngược vị thế | Có, nhiều bài (Vo & Phan 2017, 2019); nhà đầu tư VN bán mã lãi sớm, giữ mã lỗ [W36] | Có, nhưng mô tả thị trường | Hệ quả là quản trị hành vi, đã có trong ADR 0002 và 0005 |
| Lịch (Tết, thứ trong tuần, "sell in May") | Chỉ hiệu ứng trước Tết có ý nghĩa: +0,22 đến +0,26% mỗi ngày trong 2–5 phiên cuối, khoảng 13 quan sát. Hiệu ứng thứ trong tuần mất sau khi có phái sinh VN30 [W37] | Rất yếu | Không đáng xây |
| Vĩ mô (lãi suất, tỷ giá, tín dụng, margin) | Nhiều bài ARDL/VAR trong mẫu, tạp chí hạng thấp; không có kiểm định ngoài mẫu. Không có nghiên cứu về đỉnh margin | Chất lượng thấp | Chỉ làm bối cảnh |

### 2.3 Nhận diện chế độ thị trường

- **Bộ lọc xu hướng dài.** Faber (2007) và các kiểm định ở thị trường mới nổi (Fifield và cộng sự 2008) thấy quy tắc trung bình động giảm sụt giảm; các nghiên cứu sau (Rink 2023; Tharavanij và cộng sự 2015 ở Đông Nam Á) thấy khả năng dự báo giảm mạnh ở mẫu gần đây và sau phí [W40]. Ở VN chỉ có vài bài cũ, trong mẫu. Phép tính của chính app là bằng chứng VN tốt nhất tôi biết: MA200 giảm một nửa sụt giảm và mất khoảng 2 điểm lợi suất mỗi năm, nhưng trong mẫu (`GATE1-ALTERNATIVES-RESULTS.md`).
- **Độ rộng.** Không có kiểm định học thuật nào cho "% mã trên MA" hay đỉnh mới trừ đáy mới ở VN. Zweig breadth thrust dựa trên khoảng 19 tín hiệu ở Mỹ và nhạy với ngưỡng; đếm "ngày phân phối" không dự báo được giảm trong kiểm định của Bulkowski [W51]. Giá trị thật của độ rộng ở VN là **mô tả**: năm 2026 VN-Index giảm khoảng 7% trong khi VN30 −13,5%, Midcap −21,4%, Smallcap −23,3%; VN-Index loại nhóm Vingroup giảm khoảng 13,4% [W44]. Nhóm Vingroup chiếm khoảng một phần tư vốn hoá, ngân hàng và bất động sản 53–60% [W46]. Chỉ số không còn đại diện cho cổ phiếu điển hình, đúng như `WHY-2022.md` đã thấy.
- **Chỉ báo riêng của VN mà giới thực hành theo dõi:** dư nợ margin (theo quý, trễ), số tài khoản mở mới (VSDC, hằng tháng), lãi suất liên ngân hàng (NHNN, hằng tuần), chuỗi bán ròng của khối ngoại, thanh khoản so với trung bình, số mã nằm sàn [W12][W49]. Không cái nào có kiểm định dự báo; tất cả chỉ là bối cảnh.
- **Cảnh báo kiểm định nhiều lần.** Dimensional thử 720 quy tắc định thời điểm, 30 cái "chạy được" [W51]. App đã qua hơn 18 pha khám phá, nên bất kỳ quy tắc chế độ mới nào cũng phải được coi là một lần thử nữa.

### 2.4 Quản trị rủi ro cho một tài khoản cá nhân

- **Đa số người giao dịch ngắn hạn thua.** Đài Loan: dưới 1% người giao dịch trong ngày có lãi bền vững sau phí. Brazil: 97% người kiên trì hơn 300 ngày thua lỗ (hợp đồng tương lai). Ấn Độ: 88–93% cá nhân giao dịch phái sinh thua trong các năm tài chính 2022–2026 [W41]. Đây là các thị trường tương tự; **không có thống kê cấp tài khoản nào ở VN**, và con số "95% thua" trên báo không có nguồn.
- **Stop-loss.** Kaminski & Lo: stop chỉ thêm giá trị khi lợi suất có quán tính hoặc có chế độ; trong bước ngẫu nhiên nó chỉ giảm lợi suất kỳ vọng. Lo & Remorov: stop chặt thua mua-và-giữ vì phí [W42]. Ở VN có thêm ba giới hạn: không có lệnh stop ở cấp Sở (suy luận từ bảng loại lệnh), stop vô hiệu khi mã nằm sàn, và T+2,5. Stop vì vậy nên được hiểu là quy tắc quyết định, còn kích cỡ vị thế mới là cái bảo vệ tài khoản.
- **Kích cỡ vị thế.** Kelly rất nhạy với sai số ước lượng; khi edge chưa chứng minh thì mức hợp lý gần 0 [W43]. Giảm tỷ trọng khi biến động cao (Moreira & Muir) có bằng chứng trong mẫu nhưng bị phản biện ngoài mẫu (Cederburg và cộng sự) [W43]. Cách app đang làm (1% vốn gồm đệm gap, trần cứng) phù hợp với bằng chứng này.
- **Tương quan khi sụp đổ.** Độ lan truyền biến động giữa các ngành trên HOSE khoảng 60–64%, lên tới khoảng 90% trong COVID [W45]. Ngày 09/03/2026 có 320 mã giảm so với khoảng 15 mã tăng. Trần tổng rủi ro mở 5% và trần 2 vị thế mỗi ngành của ADR 0005 đúng với thực tế này, miễn là dữ liệu ngành đúng.
- **Các nhịp sụt giảm của VN-Index:** −27% (2018), khoảng −33% (2020), −40% (2022), −18% (4/2025) [W44].

### 2.5 Người giao dịch giỏi ở thị trường này làm gì khác

Phần này là tổng hợp của tôi từ các mục trên, không phải kết quả kiểm định.

1. **Họ chọn môi trường trước khi chọn mã.** Bằng chứng mạnh nhất trong repo là kết quả phụ thuộc pha thị trường (87% cổ phiếu tăng ở 2015–2021 so với 41% sau đó). Câu hỏi đầu tiên là "bao nhiêu phần thị trường đang tham gia", không phải "VN-Index ở đâu".
2. **Họ coi thanh khoản thoát và chuỗi sàn là rủi ro chính**, không phải khoảng cách tới stop.
3. **Họ biết lịch.** Ngày đảo danh mục ETF, ngày giao dịch không hưởng quyền, hạn công bố BCTC, kỳ công bố danh sách cắt margin, các đợt FTSE: đây là những ngày có dòng tiền bị ép buộc và biết trước.
4. **Người giao dịch hệ thống ở VN bị giới hạn bởi dữ liệu và sức chứa.** Các dị thường có ý nghĩa (quy mô, E/P, turnover) nằm ở cổ phiếu nhỏ, đo bằng lợi suất gộp. Sau phí, bước giá, biên độ và T+2,5, phần còn lại nhỏ và chưa ai chứng minh.
5. **Họ ghi lại quyết định trước khi biết kết quả.** Đây là điểm app đã làm tốt hơn thông lệ.

### 2.6 Bằng chứng và truyền miệng

| Điều hay được nói | Thực tế theo nguồn tìm được |
|---|---|
| "Đi theo khối ngoại" | Khối ngoại mua sau khi giá đã tăng; không có bằng chứng dự báo ngắn hạn. Năm 2026 họ bán ròng kỷ lục |
| "Đi theo tự doanh" | Không có nghiên cứu nào |
| "Mua giá trần, mai bán" | Chưa kiểm định ở VN; T+2,5 khiến việc này không thực hiện được |
| "Cổ phiếu mạnh sẽ mạnh tiếp" (momentum 6–12 tháng) | Không có ý nghĩa trong nghiên cứu tốt nhất và trong dữ liệu của app |
| "Nâng hạng là tiền ngoại đổ vào" | Dòng thụ động có lịch và có thật, nhưng ngày hiệu lực thị trường giảm và khối ngoại bán ròng |
| "Canh mua trước kỳ đảo danh mục ETF" | Có bằng chứng cũ (2008–2015) cho ETF ngoại; chưa ai công bố kiểm định cho VN30, VNDiamond, VNFinLead |
| "Margin lập đỉnh là thị trường tạo đỉnh" | Không có kiểm định; số liệu theo quý và trễ |
| "Sell in May", hiệu ứng tháng Giêng | Không có hoặc đã mất |
| "VN-Index trên MA200 là an toàn" | Giảm sụt giảm ở cấp chỉ số trong mẫu; không cải thiện kết quả chọn mã trong dữ liệu của app |

---

## Phần 3 — Đề xuất nâng cấp

### 3.0 Nguyên tắc

Mọi đề xuất tuân theo các quyết định đã có: không đổi Gate 1, Gate 2 hay ngưỡng nào của scanner; không coi nghiên cứu lịch sử là bằng chứng; giả thuyết mới phải tiền đăng ký và ghi prospective; lời văn mô tả, không thúc giục (ADR 0001, 0003; `RESEARCH-CLOSURE-RECORD.md`). Tôi chia đề xuất thành ba loại:

- **Bối cảnh (mô tả):** cho người dùng thấy sự thật về thị trường mà không gợi ý hành động.
- **Thẩm định:** kiểm tra một ý tưởng người dùng đã có.
- **Giả thuyết (ghi sổ, không hiển thị):** tín hiệu ứng viên, chỉ được ghi prospective cho tới khi qua giao thức.

Ước lượng công sức: S là dưới một tuần, M là một đến ba tuần, L là hơn một tháng. Đây là ước lượng thô của tôi.

### 3.1 Bảng xếp hạng

| Hạng | Đề xuất | Loại | Giá trị kỳ vọng | Công sức | Dữ liệu |
|---|---|---|---|---|---|
| **1** | Bảng bối cảnh thị trường đa trục | Bối cảnh | Cao | S–M | Đã có |
| **2** | Phiếu thẩm định cơ hội và lịch sự kiện | Thẩm định | Cao | M | Phần lớn đã có; lịch nhập tay |
| **3** | Nền dữ liệu: khối ngoại, ngành, chỉ số phụ, sự kiện quyền | Hạ tầng | Cao (mở khoá 4, 6, 7, 8, 9) | M | Cần nguồn mới |
| 4 | Sổ prospective cho sự kiện đảo danh mục chỉ số / ETF | Giả thuyết | Trung bình | S–M | Nhập tay từ thông báo công khai |
| 5 | Giả thuyết khối lượng bất thường (H-C), chỉ ghi sổ | Giả thuyết | Trung bình–thấp | S | Đã có |
| 6 | Bản đồ ngành (độ rộng theo ngành) | Bối cảnh | Trung bình | M, sau 3 | Cần ngành chuẩn |
| 7 | Lịch mùa KQKD và ghi chú kết quả | Thẩm định | Trung bình | M–L | Cần nguồn BCTC |
| 8 | Cờ "đầu cơ kéo dài" theo turnover 12 tháng | Thẩm định | Trung bình–thấp | M, sau 3 | Cần số cổ phiếu lưu hành |
| 9 | Bảng dòng tiền (khối ngoại, tự doanh, margin) | Bối cảnh | Thấp | M, sau 3 | Cần nguồn mới |

### 3.2 Ba việc nên làm trước

#### Đề xuất 1 — Bảng bối cảnh thị trường đa trục

- **Là gì.** Một khối trên dashboard, thay cho việc đọc thị trường chỉ qua Gate 1, gồm:
  - chế độ hai trục đã đóng băng (chỉ số × độ rộng: tăng rộng, tăng hẹp, hồi phục ngầm, yếu toàn diện);
  - % mã trên MA50 và MA200; số mã lập đỉnh và đáy 52 tuần;
  - lợi suất bình quân đều trọng số của vũ trụ so với VN-Index trong 20 và 60 phiên;
  - trạng thái VN-Index so với MA200 (chính là H-A đang được ghi sổ);
  - **thước đo căng thẳng:** số mã và tỷ lệ mã đóng cửa ở giá sàn, số mã đang trong chuỗi sàn từ 2 phiên trở lên.
- **Lý do giao dịch và bằng chứng.** Kết quả của mọi thứ app đã thử phụ thuộc vào việc thị trường rộng hay hẹp (`WHY-2022.md`), và Gate 1 gộp "tăng rộng" với "tăng hẹp" (`MARKET-REGIME-CLASSIFICATION.md` §3). Năm 2026 lặp lại đúng mô hình đó: chỉ số −7%, cổ phiếu nhỏ −23% [W44]. Số mã nằm sàn là dấu hiệu trực tiếp nhất của giải chấp, loại rủi ro mà ADR 0002 và 0005 được viết ra để chống. Bằng chứng rằng độ rộng **dự báo** được lợi suất ở VN thì không có (mục 2.3); vì vậy đây là bảng mô tả.
- **Dữ liệu.** Đã có đủ: nến ngày cổ phiếu và VN-Index. Giá sàn tính từ `exchange-rules.ts`.
- **Vị trí trong code.** Logic đã viết ở `src/lib/research/market-regime.ts` và `market-state.ts`; cần một bản tính hằng ngày trong `src/lib/market/compute-market-context.ts` (chạy bởi `scripts/build-market-context.ts`), lưu vào `MarketContextDaily` hoặc `MarketRegimeSnapshot.dimensionsJson`. Hiển thị ở `src/app/(light)/dashboard`, và đưa vào đầu vào của nhận định phiên (`src/lib/commentary/commentary-input.ts`, hiện chỉ có số mã tăng/giảm).
- **Cách kiểm chứng trước khi tin.** Không kiểm chứng như một tín hiệu, vì nó không phải tín hiệu. Hai việc cần làm: (a) kiểm tra tính đúng bằng test point-in-time như `leadership-features.test.ts` đang làm, và so khớp với artifact `regimes/sessions.ndjson`; (b) ghi trạng thái mỗi phiên vào sổ append-only để sau này có một chuỗi không bị nhìn trước. Nếu muốn dùng nó để giảm tỷ trọng thì đó là một giả thuyết mới, cần tiền đăng ký riêng.
- **Cách nó có thể gây hiểu nhầm.**
  - Người dùng đọc "tăng rộng" như đèn xanh. Giao diện cần ghi "mô tả hiện trạng, chưa có bằng chứng dự báo" ngay cạnh, và không dùng màu xanh/đỏ kiểu tín hiệu.
  - Độ rộng tính trên khoảng 281 mã do app chọn, không phải toàn thị trường, và thiếu mã đã huỷ niêm yết.
  - Từ 28/12/2026 các mã HNX vào HOSE và được tính vào VN-Index ngay; chuỗi so sánh chỉ số với bình quân đều trọng số có điểm gãy ở ngày này.
  - Phát hiện giá sàn trên giá đã điều chỉnh có thể sai ở ngày giao dịch không hưởng quyền.
  - Lưu ý: issue #28 (bảng bối cảnh cho H-B) vẫn đóng theo `XSECTION-RESULTS.md`. Bảng này không hiển thị con số H-B nào.

#### Đề xuất 2 — Phiếu thẩm định cơ hội và lịch sự kiện

- **Là gì.** Với bất kỳ mã nào người dùng đang cân nhắc (từ scanner hay tự chọn), trang mã hiện một phiếu kiểm tra cố định:
  - **Thoát được không:** vị thế dự kiến bằng bao nhiêu % giá trị giao dịch bình quân; số phiên cần để thoát ở mức 2% ADV.
  - **Lịch sử đuôi của chính mã:** số lần đóng cửa giá sàn, chuỗi sàn dài nhất, phân phối gap mở cửa, tính trên dữ liệu app có.
  - **Lịch khoá:** ngày sớm nhất bán được theo T+2,5, có tính ngày nghỉ.
  - **Sự kiện trong 10 phiên tới:** ngày công bố và ngày hiệu lực đảo danh mục chỉ số (tháng 2, 5, 8, 11 theo lịch mới của HOSE; FTSE và MarketVector hằng quý), các đợt FTSE (22/03, 21/06, 20/09/2027), ngày giao dịch không hưởng quyền, hạn công bố BCTC quý (ngày 20 và 30 sau quý), kỳ công bố danh sách cắt margin.
  - **Trạng thái chất lượng:** mã có trong danh sách không được margin, diện cảnh báo hay kiểm soát không.
  - **Tập trung:** ngành của mã so với các vị thế đang mở; tổng lỗ nếu mọi vị thế cùng sàn 3 phiên (đã được đề xuất ở tài liệu ngày 2026-12-08, mục 4.2).
  - **Bối cảnh:** chế độ thị trường từ Đề xuất 1.
- **Lý do giao dịch và bằng chứng.** Người dùng đang giao dịch bằng phán đoán trong tài khoản học phí, nên thứ họ cần là một quy trình thẩm định nhất quán. Mỗi mục gắn với một thực tế đã ghi nhận: chuỗi sàn 13–17 phiên của NVL và PDR; T+2,5; dòng tiền bị ép quanh ngày đảo danh mục (bằng chứng cũ nhưng cùng chiều); tiêu chí cắt margin trong QĐ 87 (lỗ, kiểm toán ngoại trừ, cảnh báo) là bộ lọc chất lượng do cơ quan quản lý định nghĩa. Đây là danh sách kiểm tra chứ không phải mô hình dự báo, và nó không cần edge để có ích.
- **Dữ liệu.** Thanh khoản, lịch sử sàn, gap: đã có. Lịch sự kiện: chưa có. Với một app một người dùng, cách thực tế là một bảng `MarketEvent` nhập tay hoặc bán tự động: lịch chỉ số và FTSE vài dòng mỗi quý; danh sách cắt margin là một file HOSE công bố mỗi quý; ngày không hưởng quyền cần nguồn (xem Đề xuất 3). Hạn BCTC tính được từ lịch.
- **Vị trí trong code.** Trang `src/app/(light)/symbol/[symbol]/page.tsx`; mở rộng các cảnh báo trong `src/lib/trades/trade-suggestion.ts` (đã có `gap_through_stop`, `limit_down_run`, `settlement_lockup`); module mới `src/lib/market/event-calendar.ts`; bảng mới trong `prisma/schema.prisma`. Phần tập trung dùng `src/lib/trades/risk-caps.ts`.
- **Cách kiểm chứng trước khi tin.** Kiểm tra tính đúng bằng test đơn vị với các trường hợp đã biết (NVL 11/2022 phải ra chuỗi sàn đúng; một lệnh mua trước Tết phải ra đúng ngày bán sớm nhất). Về giá trị: lưu ảnh chụp phiếu vào mỗi lệnh lúc tạo, giống `suggestionSnapshot`, để sau này so sánh lệnh có cờ và không có cờ. Với vài chục lệnh, so sánh đó chỉ phát hiện lỗi quy trình, chưa nói được gì về edge.
- **Cách nó có thể gây hiểu nhầm.**
  - Phiếu "sạch" không có nghĩa là cơ hội tốt; nó chỉ nói không thấy rủi ro đã biết. Cần ghi rõ câu đó trên phiếu.
  - Lịch nhập tay sẽ có lúc thiếu hoặc sai ngày. Mỗi sự kiện phải có nguồn và ngày nhập; phiếu phải nói "không có dữ liệu sự kiện" khác với "không có sự kiện".
  - Thống kê đuôi của một mã mới niêm yết hay ít dữ liệu sẽ trông an toàn giả.
  - Lịch chỉ số vừa đổi (QĐ 67/QĐ-HĐTV); cần đối chiếu văn bản gốc của HOSE trước khi nhập, nhất là với VNDiamond và VNFinLead.

#### Đề xuất 3 — Nền dữ liệu

- **Là gì.** Bốn việc, theo thứ tự:
  1. **Khôi phục dòng tiền khối ngoại theo mã** và thêm room còn lại. Bước hiện tại phụ thuộc vnstock đã ngừng xác thực.
  2. **Phân ngành chuẩn** thay cho bảng ánh xạ thủ công, vì trần ngành của ADR 0005 đang dựa vào nó.
  3. **Thêm chỉ số phụ:** VN30, và nếu có thì VNMidcap, VNSmallcap. Feed hiện tại đã hỗ trợ VN30 (`INDEX_SYMBOLS` trong `vn_free_bars.py`); bảng `IndexDailyBar` đã có cột `symbol`.
  4. **Bảng sự kiện quyền** (ngày không hưởng quyền, loại, tỷ lệ) và, nếu được, số cổ phiếu lưu hành.
- **Lý do.** Đây không phải tín hiệu. Nó sửa một bộ khoá rủi ro đang chạy trên dữ liệu yếu (ngành), khôi phục một dữ liệu đã mất (khối ngoại), và là điều kiện cho các đề xuất 4, 6, 7, 8, 9.
- **Nguồn thực tế.**
  - **SSI FastConnect Data** là ứng viên chính: `DailyStockPrice` có khối lượng và giá trị mua bán của khối ngoại và room; `DailyIndex` có số mã tăng, giảm, trần, sàn; `IndexComponents` có danh sách thành phần chỉ số (không có tỷ trọng). Cần tài khoản SSI của chính người dùng và khoá API [W47]. **Phí, giới hạn tần suất, độ sâu lịch sử và điều khoản dùng lại: chưa xác minh.** Phải đọc điều khoản trước khi dùng cho một app có đăng ký công khai.
  - DNSE Lightspeed và TCBS OpenAPI là phương án khác, đều cần tài khoản [W47].
  - vnstock thế hệ 6: giấy phép cộng đồng chỉ cho cá nhân và nghiên cứu, không cấp quyền với dữ liệu nguồn [W47]; tài liệu ngày 2026-12-08 đã khuyên không dùng cho bản công khai.
  - Ngành: lấy một lần từ nguồn có phân ngành rồi lưu vào `StockSymbol`; 281 mã có thể rà tay.
  - Thống kê tự doanh: HOSE đăng file PDF hằng ngày [W48]; tự động hoá việc đọc PDF tốn công và giá trị thấp, nên để sau.
- **Vị trí trong code.** `scripts/fetch_foreign_snapshot.py` và `scripts/import-foreign-flow.ts` (thay nguồn); `StockSymbol` (thêm cột ngành, cần migration); `scripts/fetch_vnindex.py` và `scripts/import-bars.ts` (thêm mã chỉ số); `src/lib/dashboard/rs-sector-display.ts` và `src/lib/trades/risk-caps.ts` (đọc ngành từ DB).
- **Cách kiểm chứng.** Theo đúng cách `vn_free_bars.py` đã làm khi đổi nguồn nến: so nguồn mới với chuỗi cũ trên một khoảng chồng lấn trước khi chuyển (với khối ngoại là tháng 6–11/2026 trong `ForeignTradeDaily`), ghi `source` trên từng dòng, và coi mọi thay đổi định dạng là lỗi cứng. Không điền lùi lịch sử từ một nguồn khác cơ sở rồi trộn vào chuỗi cũ.
- **Cách nó có thể gây hiểu nhầm.** Có dữ liệu khối ngoại và room trên màn hình sẽ mời người dùng "đi theo khối ngoại", điều mà bằng chứng không ủng hộ (mục 2.2). Dữ liệu mới nên vào DB trước, và chỉ lên giao diện ở dạng bối cảnh có chú thích. Rủi ro thứ hai là pháp lý và vận hành: thêm một phụ thuộc không có hợp đồng.

### 3.3 Các đề xuất còn lại

#### Đề xuất 4 — Sổ prospective cho sự kiện đảo danh mục chỉ số và ETF

- **Lý do và bằng chứng.** Đây là loại dòng tiền hiếm hoi có lịch, có quy mô ước lượng được và có bên bị ép giao dịch. Bằng chứng VN cùng chiều nhưng cũ và ở tạp chí trong nước (Vo & Dang 2016); không ai công bố kiểm định cho ETF nội. Ở Mỹ hiệu ứng này được báo cáo là đã co lại gần hết theo thời gian (Greenwood & Sammon 2025; tôi chỉ có tóm tắt, chưa mở bài), nên không thể giả định nó còn ở VN.
- **Dữ liệu.** Dự báo thêm/loại của các CTCK và thông báo chính thức của HOSE, nhập tay mỗi kỳ; giá đã có.
- **Vị trí.** Dùng lại hạ tầng `src/lib/prospective/` (registry append-only, `entryHash`, nhánh `prospective-registry`).
- **Kiểm chứng.** Tiền đăng ký trước kỳ đầu tiên: định nghĩa sự kiện, cửa sổ (từ công bố đến hiệu lực, và 10 phiên sau hiệu lực), chuẩn so sánh, cách tính. Ghi danh sách trước ngày công bố. Mỗi năm chỉ có 4 kỳ HOSE và 4 kỳ quý của ETF ngoại, mỗi kỳ vài mã, nên phải mất nhiều năm mới có cỡ mẫu; trước đó chỉ là mô tả.
- **Rủi ro hiểu nhầm.** Vài kỳ đầu thuận lợi sẽ trông như edge. Sự kiện trùng nhau trong cùng tuần không độc lập. Người dùng có thể mua trước theo dự báo của CTCK, trong khi chính dự báo đó có thể sai.

#### Đề xuất 5 — Giả thuyết H-C: khối lượng bất thường, chỉ ghi sổ

- **Lý do và bằng chứng.** Turnover bất thường một tháng có alpha dương trong Huang và cộng sự (một nguồn, lợi suất gộp, dấu cần đối chiếu), và hiệu ứng khối lượng cao có ở 41 nước (Kaniel và cộng sự). Tài liệu ngày 2026-12-08 nêu hai hướng còn đáng thử; hướng momentum đã đóng, hướng còn lại là đảo chiều 2–3 tháng. Tôi đặt khối lượng bất thường lên trước đảo chiều vì đảo chiều đòi mua mã đang rơi, đi ngược toàn bộ lớp rủi ro của app.
- **Dữ liệu.** Đã có. Tỷ lệ khối lượng tháng gần nhất so với 12 tháng của chính mã không cần số cổ phiếu lưu hành, nhưng khối lượng thô nhảy bậc khi có chia tách hay cổ tức cổ phiếu, nên cần bảng sự kiện quyền (Đề xuất 3) hoặc một quy tắc loại trừ.
- **Vị trí.** Thêm một hypothesis vào `src/lib/research/xsection-ranking.ts` và `src/lib/prospective/xsection-recorder.ts`, theo khuôn `XSECTION-PREREGISTRATION.md`.
- **Kiểm chứng.** Tiền đăng ký trước khi tính bất kỳ kết quả nào. Thành thật về sức mạnh thống kê: phép thử lịch sử gần như chắc chắn lại ra `DATA NO-GO` (93 tháng so với ngưỡng 96), và đây là lần thử thứ 19 trở lên. Con đường thực tế là chỉ ghi prospective, có mốc futility ở 12 và 24 tháng, không hiển thị gì trên giao diện.
- **Rủi ro hiểu nhầm.** Gate 2 đã dùng tỷ lệ khối lượng; người dùng dễ coi đây là "xác nhận" cho scanner, trong khi hai thứ đo ở hai khung thời gian khác nhau. Và sau 10 năm mới có kết luận.

#### Đề xuất 6 — Bản đồ ngành

- Hiển thị theo ngành: % mã trên MA50, lợi suất bình quân đều trọng số 20 và 60 phiên, số mã nằm sàn. Giúp người dùng thấy sự tham gia tập trung ở đâu và tránh dồn vị thế vào một ngành.
- Không có bằng chứng rằng luân chuyển ngành dự báo được lợi suất ở VN; chỉ là mô tả.
- Cần phân ngành chuẩn (Đề xuất 3). Vị trí: cạnh bảng bối cảnh, dùng lại code của Đề xuất 1.
- Rủi ro hiểu nhầm: với 281 mã, nhiều ngành chỉ có 3–5 mã, nên con số ngành thực chất là con số của vài cổ phiếu.

#### Đề xuất 7 — Lịch mùa KQKD và ghi chú kết quả

- Bản tối thiểu: lịch hạn công bố (ngày 20 và 30 sau quý) trên phiếu thẩm định, và một trường để người dùng ghi kết quả đã công bố của mã mình theo dõi. Bản đầy đủ: tăng trưởng lợi nhuận theo quý cho cả vũ trụ.
- Bằng chứng trôi giá sau KQKD ở VN mỏng; quy định buộc giải trình khi lợi nhuận đổi từ 10% trở lên cho thấy thông tin này có cấu trúc và công khai.
- Trở ngại là dữ liệu: app không có BCTC. Nguồn miễn phí có điều khoản hạn chế; nguồn có hợp đồng thì trả phí (FiinQuant; mức phí chưa xác minh). Vì vậy chỉ nên làm bản tối thiểu cho tới khi có nguồn.
- Rủi ro hiểu nhầm: "lợi nhuận tăng mạnh" trên nền thấp, hoặc do lợi nhuận bất thường; và giá thường đã phản ánh trước ngày công bố.

#### Đề xuất 8 — Cờ "đầu cơ kéo dài"

- Cảnh báo trên phiếu thẩm định khi turnover 12 tháng của mã thuộc nhóm cao nhất. Đây là bằng chứng VN mạnh nhất tìm được (có trong mô hình VN-4), và nó là cảnh báo chứ không phải tín hiệu mua.
- Cần số cổ phiếu lưu hành theo thời gian, app chưa có. Đo trên lợi suất gộp theo trọng số vốn hoá, nên không chắc đúng với nhóm mã thanh khoản cao mà app lọc.
- Rủi ro hiểu nhầm: các mã dẫn dắt hợp lệ trong pha tăng rộng cũng có turnover cao.

#### Đề xuất 9 — Bảng dòng tiền

- Khối ngoại ròng theo thị trường và theo mã, tự doanh, dư nợ margin theo quý, số tài khoản mở mới. Giới thực hành theo dõi tất cả; không cái nào có bằng chứng dự báo.
- Xếp cuối vì giá trị thấp nhất so với công sức, và vì nó mời gọi đúng thói quen "đi theo dòng tiền" mà bằng chứng không ủng hộ. Nếu làm, nên gộp vào nhận định phiên dưới dạng số liệu mô tả.

### 3.4 Ý tưởng đã cân nhắc và loại

| Ý tưởng | Lý do loại |
|---|---|
| Chỉnh ngưỡng Gate 1 / Gate 2, thêm mẫu hình (VCP, Ichimoku, cốc tay cầm) | Nghiên cứu lịch sử đã đóng; MA200 và Ichimoku đã được thử và không cải thiện; trung vị lệnh −3% nằm ở setup và cách thoát, không ở bộ lọc |
| Bộ lọc momentum hoặc RS xếp hạng làm tín hiệu | `NO CANDIDATE` trong dữ liệu app; không có ý nghĩa trong nghiên cứu VN tốt nhất; audit nội bộ thấy nhóm RS cao nhất có lợi suất kỳ vọng tệ nhất |
| Bộ lọc "mua đuổi giá trần" / "bắt đáy giá sàn" | Chưa kiểm định ở VN; T+2,5 khiến chiều mua trần không thoát được; chiều bắt sàn đi ngược lớp rủi ro. Nếu muốn nghiên cứu, cần giá thô và bảng sự kiện quyền trước |
| Tín hiệu "đi theo khối ngoại" hoặc "đi theo tự doanh" | Khối ngoại giao dịch theo phản hồi dương; tự doanh không có nghiên cứu nào; dữ liệu khối ngoại của app đang hỏng và không có lịch sử |
| Mô hình học máy dự báo giá, hoặc để tác tử AI chọn mã | Không có dữ liệu ngoài mẫu; Paper Lab đã được chính app đánh giá là lạc quan hơn thực tế và không phải bằng chứng; thêm vào chỉ tăng số lần thử |
| Dữ liệu trong phiên, sổ lệnh, chiến lược ATO/ATC | App được thiết kế cho dữ liệu cuối ngày và plan chốt trước ATO; không có nguồn trong phiên đáng tin; không khớp với một tài khoản không ngồi bảng |
| Chiến lược T+0, bán khống, phòng hộ bằng phái sinh | T+0 và bán khống chưa có (sớm nhất nửa cuối 2027); phái sinh nằm ngoài phạm vi tài khoản học phí không đòn bẩy |
| Bộ lọc theo lịch (Tết, tháng Giêng, thứ trong tuần) | Chỉ hiệu ứng trước Tết còn ý nghĩa, nhỏ hơn chi phí khứ hồi, khoảng 13 quan sát |
| Định thời điểm theo vĩ mô (lãi suất, tỷ giá, tín dụng) | Bằng chứng chất lượng thấp, trong mẫu; dữ liệu trễ |
| Bộ lọc giá trị / quy mô (E/P, cổ phiếu nhỏ) | Có bằng chứng nhưng là nhân tố dài hạn ở cổ phiếu nhỏ, kém thanh khoản; không hợp với swing và với bộ lọc thanh khoản của app; cần BCTC |
| "Đón dòng tiền nâng hạng FTSE" như một bộ lọc | Chỉ 27 mã, tỷ trọng 0,03–0,31% của chỉ số; ngày hiệu lực đợt một thị trường giảm. Giữ ngày các đợt trong lịch sự kiện là đủ |
| Chỉ số "độ thù nghịch" tổng hợp thành một con số | `hostility-gauge.ts` đã ghi rõ không có điểm tổng hợp nào được tính; gộp nhiều thước đo chưa kiểm định thành một số tạo cảm giác chính xác giả |

### 3.5 Điều chưa xác minh được

1. Mọi quy định giao dịch của HOSE, HNX, VSDC: dựa trên tài liệu CTCK và báo chí; không mở được trang gốc.
2. Số liệu và dấu trong Huang–Liu–Shu (2023): tôi chỉ xác nhận abstract; cần đọc bảng gốc trước khi dùng cho Đề xuất 5 và 8.
3. Lịch xét chỉ số mới có áp dụng cho VNDiamond và VNFinLead không; quy tắc hiện hành của hai chỉ số này.
4. HOSE hiện còn công bố thống kê tự doanh hằng ngày không (xác nhận được tháng 4/2025; có tin trái chiều).
5. Phí, giới hạn, độ sâu lịch sử và điều khoản dùng lại của SSI FastConnect, DNSE, TCBS OpenAPI, FiinQuant.
6. Dữ liệu `ForeignTradeDaily` trên production có còn được ghi sau 10/11/2026 không; cron nhận định phiên được kích hoạt từ đâu (không thấy trong `vercel.json` hay workflows).
7. **Đỉnh VN-Index năm 2026.** Tài liệu ngày 2026-12-08 ghi đỉnh 1.912 (20/01/2026) và nhịp điều chỉnh chưa vượt 15%. Nguồn web lần này ghi mức đóng cửa kỷ lục 1.927,94 (18/05/2026) và 1.629,68 (26/11/2026), tức khoảng −15,5%. Nếu đúng, điều kiện "một nhịp VN-Index giảm hơn 15%" của ADR 0001 có thể đã xảy ra trong cửa sổ prospective. Cần kiểm tra bằng chuỗi `IndexDailyBar` của chính app; tôi không có quyền đọc DB.
8. Độ dài chuỗi sàn của NVL và PDR (13–14 hay 17 phiên); số mã sàn ngày 09/03/2026 (165 hay 233).
9. Mức trần room 49% / 30%, phí môi giới và phí Sở hiện hành, các sửa đổi của QĐ 87 và TT 96.
10. Thống kê lãi lỗ cấp tài khoản của nhà đầu tư cá nhân Việt Nam: không tồn tại trong nguồn công khai tôi tìm được.

---

## Nguồn

### Tài liệu trong repo (đã mở)

- `CONTEXT.md`; `docs/adr/0001`–`0006`
- `docs/research/vn-swing-trading-system-deep-research.md` (2026-12-08)
- `docs/trading/algorithm-map.md`; `docs/trading/market-context-phase1a.md`
- `docs/trading/replay/RESEARCH-CLOSURE-RECORD.md`, `XSECTION-RESULTS.md`, `XSECTION-PREREGISTRATION.md` (§10), `GATE1-ALTERNATIVES-RESULTS.md`, `MARKET-REGIME-CLASSIFICATION.md` (§0–3), `BASELINE-EDGE-VERDICT.md` (§1), `WHY-2022.md` (phần mở đầu)
- `docs/proposals/analytics-menu-proposal.md` (§1–5)
- `prisma/schema.prisma`; `vercel.json`; `.github/workflows/production-bar-import.yml`, `prospective-recorder.yml`
- `scripts/vn_free_bars.py`, `fetch_stock_bars.py`, `fetch_vnindex.py`, `fetch_foreign_snapshot.py`
- `src/lib/commentary/commentary-input.ts`; `src/lib/research/leadership-features.ts`, `market-state.ts`, `xsection-ranking.ts`; `src/lib/dashboard/hostility-gauge.ts`, `rs-sector-display.ts`; `src/lib/trades/risk-caps.ts`; `src/lib/market/exchange-rules.ts`; `src/lib/position-sizing.ts`; `src/lib/scanner/momentum-watch.ts`

### Nguồn web

**Vi cấu trúc và quy định**
- [W1] FTSE Russell, FAQ về tái phân loại Việt Nam, v1.3 (8/2026), **gốc** — https://www.lseg.com/content/dam/ftse-russell/en_us/documents/policy-documents/ftse-faq-document-vietnam-reclassification.pdf
- [W2] FTSE Russell, thông cáo 9/2025 và 9/2026, **gốc** — https://www.lseg.com/en/media-centre/press-releases/ftse-russell/2025/ftse-russell-country-classification-september-2025 ; https://www.lseg.com/en/media-centre/press-releases/ftse-russell/2026/ftse-country-classification-review-september-2026
- [W3] Quyết định 87/QĐ-UBCK về giao dịch ký quỹ (2017), **gốc** — https://mbs.com.vn/files/uploads/2025/04/qd-87_2017_ubck-vv-ban-hanh-quy-che-huong-dan-giao-dich-ky-quy-ck.pdf
- [W4] DNSE, quy định giao dịch sau KRX (4/2025) — https://cdn.dnse.com.vn/dnse-news/2023/10/DNSE_Cap-nhat-quy-dinh-giao-dich-sau-KRX_2025.pdf
- [W5] VNDIRECT, tài liệu KRX — https://www.vndirect.com.vn/cmsupload/beta/VNDIRECT-KRX.pdf
- [W6] HOSE thống nhất biên độ 7% cho cổ phiếu chuyển từ HNX (12/2026) — https://vietstock.vn/2026/12/hose-thong-nhat-bien-do-7-sau-khi-tiep-nhan-co-phieu-niem-yet-hnx-143-1523361.htm
- [W7] Quy định với cổ phiếu chuyển từ HNX sang HOSE — https://mekongasean.vn/quy-dinh-ve-cac-co-phieu-chuyen-tu-san-hnx-sang-hose-62858.html
- [W8] Thanh toán T+2 từ 29/08/2022 — https://vneconomy.vn/chinh-thuc-giao-dich-t2-tu-ngay-29-8.htm ; https://hsc.com.vn/en/tin-tuc/thong-bao-rut-ngan-thoi-gian-thanh-toan-chung-khoan.html
- [W9] Chủ tịch VSDC về CCP và giao dịch xuyên trưa (18/12/2026) — https://cafef.vn/chu-tich-vsdc-nghien-cuu-giao-dich-chung-khoan-xuyen-trua-188261218132845388.chn
- [W10] VSDC về thời điểm T+0 và bán khống — https://nguoiquansat.vn/lanh-dao-vsdc-tiet-lo-thoi-diem-trien-khai-t-0-va-ban-khong-297283.html
- [W11] Dự thảo đổi cách tính hạn mức margin (12/2026) — https://bbw.vn/bo-tai-chinh-de-xuat-doi-cach-tinh-han-muc-margin-them-tran-dau-tu-trai-phieu-62008.html
- [W12] Dư nợ margin 2026 — https://cafef.vn/chung-khoan-viet-nam-mat-13-trieu-ty-dong-von-hoa-188260722225851876.chn ; https://cafef.vn/du-no-margin-lap-ky-luc-gan-nua-trieu-ty-nhom-ctck-co-ngan-hang-hau-thuan-but-pha-manh-188261020224610491.chn ; https://vietnamfinance.vn/nha-dau-tu-vay-457500-ty-dong-do-len-san-thanh-khoan-chung-khoan-van-lao-doc-d152638.html
- [W13] Chuỗi sàn NVL, PDR (11/2022) — https://cafef.vn/phat-dat-pdr-len-tieng-ve-viec-co-phieu-giam-san-10-phien-lien-tiep-voi-hon-120-trieu-co-phieu-chat-san-khong-ai-mua-20221118123843133.chn ; https://cafef.vn/lien-tuc-giam-san-trang-ben-mua-nvl-va-pdr-da-lay-di-bao-nhieu-diem-cua-vn-index-tu-dau-thang-11-20221122011341847.chn ; https://nguoiquansat.vn/co-phieu-nvl-pdr-nrc-da-duoc-giai-cuu-bao-gio-den-luot-hpx-69963.html
- [W14] Cú sốc thuế quan 4/2025 — https://vnexpress.net/chung-khoan-giam-88-diem-4869378.html ; https://pinetree.vn/wp-content/uploads/2025/04/Market-brief_04092025.pdf ; https://www.abs.vn/wp-content/uploads/2025/04/Daily_250411.pdf
- [W15] Phiên 09/03/2026 — https://vnexpress.net/vn-index-mat-hon-90-diem-5048146.html ; https://viettimes.vn/tu-cu-roi-ky-luc-115-diem-ngay-93-den-nhung-lan-vnindex-lao-doc-manh-nhat-post195404.html
- [W16] Phiên 22/07/2026 — (cùng bài đầu của [W12])
- [W17] Phiên 26/11/2026 — https://thoibaonganhang.vn/luc-ban-thao-cuoi-phien-khien-vn-index-boc-hoi-gan-58-diem-191276.html ; https://cafef.vn/2-lan-vn-index-chao-dao-co-luc-thoi-bay-36-ty-usd-von-hoa-188261127140203223.chn
- [W18] Nghị định 245/2025 và room ngoại — https://vnexpress.net/cong-ty-dai-chung-khong-duoc-tu-quyet-room-ngoai-4938310.html ; https://thoibaotaichinhvietnam.vn/minh-bach-room-ngoai-tai-doanh-nghiep-niem-yet-208063-208063.html
- [W19] MSCI 6/2026 — https://theinvestor.vn/vietnam-left-off-msci-watch-list-despite-market-reforms-d19394.html ; https://vir.com.vn/vietnam-not-in-msci-upgrade-watchlist-despite-capital-market-progress-155395.html
- [W20] Khối ngoại bán ròng 2026 — https://vietstock.vn/2026/12/khoi-ngoai-ban-rong-ky-luc-hon-133-ngan-ty-dong-sau-11-thang-830-1520788.htm ; https://vietstock.vn/2026/10/nang-hang-roi-vi-sao-khoi-ngoai-van-ban-rong-830-1498618.htm
- [W21] Thông tư 68/2024 và 08/2026 — https://vcci.com.vn/van-ban-phap-luat/68-2024-tt-btc ; https://baochinhphu.vn/thong-tu-08-tao-them-thuan-loi-hut-von-ngoai-tren-thi-truong-chung-khoan-102260203195019526.htm
- [W22] Hợp đồng tương lai VN100 — https://vneconomy.vn/hop-dong-tuong-lai-vn100-buoc-tien-moi-cua-thi-truong-phai-sinh-viet-nam.htm
- [W23] Thuế 0,1% theo Luật Thuế TNCN mới — https://vietnambiz.vn/luat-thue-tncn-moi-them-uu-dai-cho-quy-dau-tu-giu-nguyen-thue-01-voi-giao-dich-co-phieu-202512101414578.htm
- [W24] Tỷ trọng giao dịch khối ngoại — https://baodauthau.vn/hose-nha-dau-tu-nuoc-ngoai-ban-rong-hon-10267-ty-dong-trong-thang-11-post214662.html ; https://thoibaotaichinhvietnam.vn/chung-khoan-thang-62026-khoi-ngoai-chiem-hon-138-giao-dich-200247.html
- [W25] Số tài khoản 11/2026 — https://doanhnghiephoinhap.vn/nha-dau-tu-ca-nhan-mo-moi-hon-281000-tai-khoan-chung-khoan-trong-thang-11-155993.html

**Động lực lợi nhuận**
- [W26] Huang, Liu & Shu (2023), *Pacific-Basin Finance Journal* 82 — https://doi.org/10.1016/j.pacfin.2023.102176 ; https://econpapers.repec.org/RePEc:eee:pacfin:v:82:y:2023:i:c:s0927538x23002470
- [W27] Vo & Truong (2018), *J. Behavioral and Experimental Finance* — https://doi.org/10.1016/j.jbef.2017.12.002
- [W28] Truong, Cao, Friday & Doan (2023), *Int. J. Financial Studies* — https://doi.org/10.3390/ijfs11020058
- [W29] Le Quy Duong & Bertrand (2023), *Managerial Finance* — https://doi.org/10.1108/MF-01-2022-0013
- [W30] Tran (2007); Farber, Nguyen & Vuong (2006), bản thảo — https://ideas.repec.org/p/osf/osfxxx/6ru75.html ; https://ideas.repec.org/p/sol/wpaper/06-005.html
- [W31] Chen, Gao, He, Jiang & Xiong (2019), *J. Econometrics* (Trung Quốc) — https://ideas.repec.org/a/eee/econom/v208y2019i1p249-264.html ; https://arxiv.org/abs/1503.03548
- [W32] Vo (2017), *Int. Review of Financial Analysis* — https://doi.org/10.1016/j.irfa.2017.05.007 ; Nguyen, Huynh & Huynh (2024) — https://doi.org/10.1108/JED-12-2022-0244 ; Dang, Le & Trinh (2025) — https://publisher.unimas.my/ojs/index.php/IJBS/article/view/9543
- [W33] Thông tư 96/2020/TT-BTC về công bố thông tin, **gốc** — https://mbs.com.vn/files/uploads/2025/04/96_2020_tt-btc_huong-dan-cbtt-tren-ttck.pdf
- [W34] Vo & Dang (2016), hai bài về FTSE Vietnam và VNM ETF — https://ktpt.edu.vn/Uploads/Bai%20bao/2016/So%20223/374152.pdf ; https://js.vnu.edu.vn/EAB/article/view/3603/3193
- [W35] Quy tắc chỉ số HOSE v4.0 (bản dịch) — https://static2.vietstock.vn/vietstock/2024/12/30/20241230_25_12_hose_index_4_0_translation.pdf ; HOSE chuẩn hoá ngày xét chỉ số (08/10/2026) — https://vietnamnews.vn/economy/1801373/hose-restructures-index-rules-and-standardises-review-dates.html ; ví dụ báo cáo dự báo của CTCK — https://acbs.com.vn/acbsmedia/2026/07/ETF-Forecast-report-VN30_2026Q3.pdf
- [W36] Vo & Phan (2017, 2019) — https://ideas.repec.org/a/eee/beexfi/v13y2017icp33-41.html ; https://ideas.repec.org/a/eee/pacfin/v53y2019icp321-330.html ; hiệu ứng ngược vị thế — https://vjol.info.vn/index.php/ed/article/view/34279
- [W37] Truong, Friday & Nguyen (2025), hiệu ứng Tết — https://doi.org/10.3390/jrfm18080448 ; Truong & Friday (2021) — https://mdpi.com/2227-7072/9/3/43
- [W38] Zaremba và cộng sự (2021), *Economic Modelling* — https://doi.org/10.1016/j.econmod.2020.04.006
- [W39] Kaniel, Ozoguz & Starks (2012), *J. Financial Economics* — https://ideas.repec.org/a/eee/jfinec/v103y2012i2p255-279.html

**Chế độ thị trường và rủi ro**
- [W40] Faber (2007) — https://papers.ssrn.com/sol3/papers.cfm?abstract_id=962461 ; Fifield, Power & Knipe (2008) — https://ideas.repec.org/a/taf/apfiec/v18y2008i19p1515-1532.html ; Rink (2023) — https://doi.org/10.1007/s11408-023-00433-2 ; Tharavanij và cộng sự (2015) — https://pmc.ncbi.nlm.nih.gov/articles/PMC4583561 ; Metghalchi và cộng sự (2013) — https://ideas.repec.org/a/buc/jpredm/v7y2013i2p11-27.html
- [W41] Barber, Lee, Liu & Odean (2014) — https://ideas.repec.org/a/eee/finmar/v18y2014icp1-24.html ; Chague, De-Losso & Giovannetti — https://papers.ssrn.com/sol3/papers.cfm?abstract_id=3423101 ; SEBI — https://www.business-standard.com/markets/news/net-losses-of-traders-in-fo-widens-in-fy25-sebi-study-125070701221_1.html
- [W42] Kaminski & Lo (2014) — https://dspace.mit.edu/bitstream/handle/1721.1/114876/Lo_When%20Do%20Stop-Loss.pdf ; Lo & Remorov (2017) — https://dspace.mit.edu/handle/1721.1/107017
- [W43] Moreira & Muir (2017) — https://www.nber.org/papers/w22208 ; Cederburg và cộng sự — https://www.lehigh.edu/~xuy219/research/COWY.pdf ; MacLean, Thorp & Ziemba (2010) — https://www.stat.berkeley.edu/~aldous/157/Papers/Good_Bad_Kelly.pdf
- [W44] Các nhịp sụt giảm của VN-Index (thứ cấp) — https://www.finhay.com.vn/cac-cu-sap-lich-su-cua-chung-khoan-viet-nam ; chênh lệch giữa VN-Index và các nhóm vốn hoá năm 2026 — https://cafef.vn/vn-index-chi-giam-7-vi-sao-nhieu-nha-dau-tu-van-thua-lo-nang-188261215142609891.chn ; đỉnh 18/05/2026 — https://vtcnews.vn/vn-index-tiep-tuc-lap-dinh-lich-su-moi-ar1018723.html
- [W45] Lan truyền biến động giữa các ngành trên HOSE — https://link.springer.com/article/10.1007/s10644-022-09446-9
- [W46] Tập trung vốn hoá — https://static2.vietstock.vn/vietstock/2026/4/10/form_factsheet_mcindices_vn_t04_2026.pdf ; https://vnbusiness.vn/ngan-hang-bat-dong-san-chiem-53-von-hoa-chung-khoan-viet-nam.html
- [W51] Dimensional về 720 quy tắc định thời điểm — https://www.dimensional.com/at-de/insights/we-found-30-timing-strategies-that-worked-and-690-that-didnt ; Bulkowski về ngày phân phối — https://thepatternsite.com/DistributionDay.html ; Zweig breadth thrust (blog) — https://sentimentrader.com/blog/about-that-near-miss-zweig-breadth-thrust

**Nguồn dữ liệu**
- [W47] SSI FastConnect Data — https://guide.ssi.com.vn/ssi-products/fastconnect-data/api-specs ; vnstock — https://github.com/thinh-vu/vnstock ; https://vnstocks.com/onboard/giay-phep-su-dung ; DNSE Lightspeed — https://hdsd.dnse.com.vn/san-pham-dich-vu/lightspeed-api-truoc-krx/iii.-market-data/2.-dac-ta-thong-tin-cac-message/2.2.-topics ; TCBS OpenAPI — https://developers.tcbs.com.vn/specs/tcbs-openapi-v1.0.0-vi.pdf ; FiinQuant — https://docs.fiinquant.vn/ ; chính sách nội dung Simplize — https://simplize.vn/content-policy
- [W48] HOSE, thống kê giao dịch tự doanh ngày 28/04/2025 (bản đăng lại của DNSE) — https://www.dnse.com.vn/senses/tin-tuc/hose-thong-ke-giao-dich-tu-doanh-ngay-28042025-35042309
- [W49] VSDC, thông báo số tài khoản — https://vsd.vn/en/ad/189821 ; NHNN, lãi suất liên ngân hàng hằng tuần — https://sbv.gov.vn/documents/20117/10326579/11-15.5.2026.pdf.pdf/bfe00850-b7f6-367a-3450-942c566e5579
