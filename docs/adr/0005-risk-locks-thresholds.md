---
status: accepted
---

# Ngưỡng khoá rủi ro: soft halt −8%, hard cap −15%, trần rủi ro mở 5%, tối đa 2 vị thế mỗi ngành

ADR 0002 yêu cầu khoá khi chạm ngưỡng dừng mềm hoặc trần lỗ cứng, và ADR 0004 chọn trần cứng thay cho cảnh báo, nhưng chưa ghi con số nào. ADR này chốt các con số trước khi khoá được bật, để không ai chỉnh ngưỡng sau khi đã nhìn thấy kết quả. Mọi ngưỡng chỉ áp cho tài khoản học phí. Mô phỏng ở `docs/research/vn-swing-trading-system-deep-research.md` §4.1 (20.000 đường, 100 lệnh) cho thấy ở rủi ro 0,5% thực tại stop, MDD trung vị là 6,5% và p95 là 12,6%, còn xác suất chạm −15% chỉ 1,6% nếu edge là 0,16R. Vì vậy:

- **Soft halt** (khoá tạo lệnh mới tới khi ghi review) khi một trong bốn điều kiện đúng: drawdown từ đỉnh vốn ≤ −8%; lỗ tuần ≤ −3%; 5 lệnh thua liên tiếp; hoặc 2 lệnh `RULE_VIOLATION` trong 10 lệnh đóng gần nhất. −8% nằm giữa MDD trung vị và p95, nên kỹ năng thật thỉnh thoảng sẽ bị nhắc review nhưng hiếm khi tới trần cứng. Chuỗi 5 thua gặp thường xuyên (chuỗi thua dài nhất trong 100 lệnh có trung vị 7), nên đây là lời nhắc dừng lại xem, không phải bằng chứng hỏng.
- **Hard cap −15%**: đóng tài khoản học phí, quay về paper (ADR 0002). Review không mở lại được; chỉ một quyết định mới, ghi thành ADR, mới cho mở tài khoản mới.
- **Kill switch thủ công**: người dùng tự khoá bất cứ lúc nào; mở lại chỉ bằng thao tác nhập lý do (không rỗng), và cả lần khoá lẫn lần mở đều được ghi lại.
- **Trần cứng tổng rủi ro mở 5% vốn**, gồm đệm gap. Lý do là tương quan tăng khi sụp đổ (§4.1): 5 vị thế 1% không phải 5 rủi ro độc lập mà là một rủi ro 5% cộng đệm gap, như giải chấp 2022 khi một phần ba số mã cùng nằm sàn. Ngưỡng cảnh báo 3% hiện có được giữ nguyên, đứng trước trần. `baseRiskPerTradePct` không được nâng.
- **Tối đa 2 vị thế mở mỗi ngành**, vì ngân hàng, chứng khoán và bất động sản cùng nằm sàn khi giải chấp.
- **Trần thanh khoản mặc định 2% ADV** (thay cho 10%), vì 10% quá rộng cho lúc thoát khi thị trường xấu. Ngưỡng cảnh báo 1% ADV của ADR 0004 được giữ.

## Định nghĩa

- **Vốn** là vốn thực hiện của tài khoản học phí: vốn nạp ròng cộng lãi lỗ ròng sau phí và thuế của các lệnh tiền thật đã đóng. Không dùng giá trị đánh dấu thị trường (mark-to-market) của vị thế đang mở: app không có giá trong phiên đủ tin cậy, và rủi ro chưa thực hiện đã bị trần rủi ro mở chặn riêng. Nạp và rút tiền điều chỉnh vốn nhưng không tính là lãi lỗ.
- **Đỉnh vốn** là giá trị vốn lớn nhất từng đạt, ghi nhận tại thời điểm mỗi lệnh đóng (và ở mốc nạp ban đầu). Drawdown = vốn hiện tại / đỉnh vốn − 1. Trần lỗ cứng −15% dùng cùng thước đo này.
- **Lỗ tuần** là tổng lãi lỗ ròng của các lệnh đóng trong tuần lịch (thứ Hai tới Chủ nhật, giờ Việt Nam), chia cho vốn cuối tuần trước. Tuần đầu dùng vốn nạp ban đầu. Chỉ lệnh đã đóng được tính.
- **Lệnh thua** là lệnh đóng có lãi lỗ ròng âm; lệnh lãi hoặc hoà vốn cắt chuỗi. Chuỗi và cửa sổ 10 lệnh xếp theo thời điểm đóng.
- **Review** là một bản ghi nhật ký tạo sau thời điểm khoá, có nguyên nhân và điều chỉnh bằng chữ, và mọi lệnh đóng kể từ lần khoá đã được gán nhãn `Tuân thủ`. Chỉ khi đủ các điều kiện đó soft halt mới được mở. Sau review, bộ đếm chuỗi thua và cửa sổ 10 lệnh chỉ tính các lệnh đóng sau review; điều kiện drawdown và lỗ tuần chỉ được xét lại khi có một lệnh thua đóng, để một khoản lỗ cũ không khoá lại ngay trong vòng lặp vô tận. Lỗ tuần tự rearm sang tuần sau.
- **Lệnh chưa có stop** là rủi ro chưa biết, không phải 0 (`CONTEXT.md`). Khi có ít nhất một lệnh mở chưa có stop, trần rủi ro mở coi như vượt và chặn mọi lệnh mới cho tới khi stop được nhập. Việc nhập stop phải để lại lịch sử, không ghi đè.
- **Tổng rủi ro mở** tính như `CONTEXT.md`: (giá vào − stop + đệm gap theo sàn) × khối lượng, cộng cho mọi vị thế mở và lệnh sắp tạo, so với vốn hiện tại.
- **Mã chưa có ngành** thì cảnh báo, không chặn: không biết ngành là thiếu dữ liệu, không phải bằng chứng trùng ngành. Cảnh báo phải nêu rõ trần ngành chưa được kiểm tra cho mã đó.

## Considered Options

- Chỉ có trần lỗ cứng −15%, không có soft halt: bị loại, vì khi chạm −15% thì đã muộn; chuỗi thua và vi phạm kỷ luật cần dừng sớm để review, đúng mục đích rèn kỷ luật của ADR 0002.
- Soft halt ở −5%: bị loại, vì ở 0,5% rủi ro mỗi lệnh MDD trung vị đã là 6,5%, nên khoá sẽ nổ gần như liên tục và người dùng sẽ học cách review qua loa.
- Drawdown theo giá trị đánh dấu thị trường: bị loại, vì thiếu giá trong phiên đáng tin và dễ khoá vì nhiễu; rủi ro chưa thực hiện đã nằm trong trần rủi ro mở.
- Giữ tổng rủi ro mở 3% chỉ như cảnh báo: bị loại, vì ADR 0004 đã chọn trần cứng. Trần 4% bị loại vì chỉ cho 4 vị thế 1% trong khi sizing hiện hành cho phép 5; trần 6% bị loại vì để lọt cả kịch bản 5 vị thế cùng sàn kèm đệm gap.
- Trần ngành theo rủi ro (≤ 1,5× rủi ro mỗi lệnh) thay cho số vị thế: bị loại ở bước này, vì cần phân loại ngành chính xác hơn mức dữ liệu hiện có; đếm vị thế đơn giản, kiểm tra được. Có thể xét lại bằng một ADR sau.
- Chặn cả mã chưa có ngành: bị loại, vì một lỗ hổng dữ liệu sẽ chặn lệnh hợp lệ và người dùng sẽ gán ngành bừa để qua.
- Giữ trần thanh khoản 10% ADV: bị loại, vì quá rộng cho lúc thoát khi thị trường xấu; 1% bị loại làm mặc định cứng vì sẽ đưa nhiều lệnh nhỏ về 0 cổ, nên 1% giữ ở vai trò cảnh báo.
