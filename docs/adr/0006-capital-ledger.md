---
status: accepted
---

# Sổ vốn append-only; gõ nhầm vốn được sửa tại mốc của chính nó, trong 24 giờ

ADR 0005 định nghĩa vốn là vốn nạp ròng cộng lãi lỗ đã thực hiện, và nói nạp/rút điều chỉnh vốn từ thời điểm đó trở đi. Bản đầu của khoá rủi ro (#29) lại đọc một con số duy nhất, `UserTradingSettings.accountEquityVnd`, và áp nó trước mọi lịch sử. Hệ quả (#32): gõ nhầm vốn có thể ghi trần cứng vĩnh viễn, và tăng vốn gỡ ngược soft halt cũng như trần cứng chưa được ghi.

Quyết định:

- **Sổ vốn `CapitalEvent`** là nguồn vốn nạp duy nhất của khoá rủi ro: mỗi dòng có số tiền có dấu, mốc `occurredAt`, lý do, và không bao giờ bị sửa hay xoá. Cột `accountEquityVnd` được giữ, vẫn cập nhật cùng lúc, nhưng chỉ còn cho định cỡ vị thế. Sổ trống thì biến môi trường `TRADING_ACCOUNT_EQUITY_VND` được coi là một khoản nạp trước mọi lịch sử.
- **Đổi vốn ở Cài đặt** ghi phần chênh thành `DEPOSIT`/`WITHDRAWAL` có mốc là lúc lưu. Lần đầu (sổ trống) ghi `INITIAL` có mốc là lệnh sớm nhất hoặc lúc lưu, lấy cái sớm hơn. Migration backfill một `INITIAL` cho mỗi dòng Cài đặt có vốn, có mốc là lệnh sớm nhất (theo `entry_date` hoặc `created_at`) hoặc lúc tạo dòng Cài đặt, lấy cái sớm hơn, để phát lại sau migration cho đúng kết quả như trước. `created_at` của dòng backfill là `updated_at` của dòng Cài đặt (lúc con số đó được nhập lần cuối), không phải lúc deploy, để vốn ban đầu không thành sửa được trong 24 giờ sau deploy.
- **Nạp/rút không đổi drawdown hay lỗ tuần tính theo %**: tại mốc nạp/rút, đỉnh vốn, vốn đầu tuần và lãi lỗ tuần được nhân cùng hệ số vốn sau / vốn trước. Nạp thêm không xoá được drawdown đã có; rút ra không tạo drawdown. Khoá đã chạm trước mốc đó giữ nguyên, vì phát lại không quay lại lịch sử.
- **Gõ nhầm được sửa bằng `CORRECTION`**, không bằng một lần nạp/rút ngược. Một lần nạp/rút ngược chỉ có hiệu lực từ lúc lưu, nên mọi lệnh đóng ở giữa vẫn bị đo trên con số sai. Bản sửa mang đúng `occurredAt` của lần nhập bị sửa, nên khi phát lại hai dòng cộng gộp tại cùng một mốc và triệt tiêu như thể con số sai chưa từng có. Soft halt không được lưu, nên tự biến mất khi phát lại. Mốc `HARD_CAP_REACHED` đã ghi mất cơ sở khi một bản sửa ghi sau nó sửa một lần nhập có hiệu lực tại hoặc trước lúc chạm trần. Phát lại khi đó quyết định lại: vẫn chạm thì trần cứng được ghi lại ở thao tác kế tiếp. Dòng cũ vẫn nằm trong sổ khoá, và lần lưu bản sửa ghi thêm một dòng kiểm toán `HARD_CAP_VOIDED` (mốc trần nào, bản sửa nào, sửa lần nhập nào, lý do). Phát lại không đọc dòng này.
- **Giới hạn bản sửa**, để nó không thành cửa sau gỡ khoá thật:
  - Đích là một lần nhập bất kỳ (ban đầu, nạp, rút; không phải một bản sửa) được ghi trong 24 giờ qua, không chỉ lần gần nhất. Gõ nhầm rồi nhập lại số đúng ở chế độ nạp/rút thì lần nhầm không còn là lần gần nhất, nhưng vẫn phải sửa được.
  - Bản sửa chỉ đưa số tiền của đích **về phía 0**: số sau sửa (gốc cộng mọi bản sửa của nó) nằm giữa 0 và số gốc, tức cùng dấu hoặc bằng 0 và trị tuyệt đối không lớn hơn. Nếu không, "sửa" một lần nạp 10 triệu thành 1.010 triệu sẽ dựng lại quá khứ với vốn lớn hơn và gỡ một trần cứng hay soft halt thật chạm sau đó. Phần vượt quá là tiền thật vào/ra: server từ chối và nói khoảng vốn nạp ròng hợp lệ; người dùng sửa tới giới hạn rồi ghi phần còn lại thành nạp/rút từ bây giờ. Không tự tách thành hai sự kiện, để mỗi lần lưu ghi đúng một dòng và một lựa chọn của người dùng.
  - Phải có lý do bằng chữ. Sau 24 giờ, mọi thay đổi chỉ còn là nạp/rút từ bây giờ.
  - Hệ quả chấp nhận: vốn ban đầu gõ THẤP hơn thật không sửa lên được; phần thiếu là một lần nạp từ bây giờ, và lỗ đã đo trên con số thấp giữ nguyên.
- **Cài đặt gợi ý bản sửa**: ở chế độ nạp/rút, khi con số mới đảo lại (một phần) một lần nhập còn sửa được, form hiện gợi ý chuyển sang sửa nhập nhầm cho đúng lần nhập đó, thay vì lặng lẽ ghi một lần nạp/rút ngược.
- **Sự kiện làm sổ không phát lại được bị từ chối**, không có lựa chọn xác nhận: nếu phát lại sổ cộng sự kiện định ghi cho trạng thái "không tính được" (vốn ≤ 0 tại một mốc, lệnh đóng trước mốc nạp đầu tiên, lệnh lỗ vượt vốn) trong khi hiện tại vẫn tính được, server không ghi. Sổ append-only nên một dòng như vậy sẽ để khoá ở "không tính được" vĩnh viễn. Sổ đang hỏng sẵn thì không chặn, để còn sửa được.
- **Lưu đồng thời**: lần lưu lấy `pg_advisory_xact_lock(hashtext(userId))` trong giao dịch trước khi đọc lại sổ; sổ khác với lúc tính (theo tập id) thì không ghi gì và báo tải lại.
- **`closeTrade` ghi `HARD_CAP_REACHED` ngay** khi lệnh đóng đưa drawdown chạm −15%. Đóng lệnh là thao tác của người dùng, cùng loại với guard tạo lệnh. Đọc trạng thái (tải trang) vẫn không ghi gì.
- **Cài đặt xác nhận trước khi lưu** một thay đổi vốn làm đổi trạng thái khoá (khác trạng thái, khác mốc soft halt, có hoặc mất trần cứng). Server tính trạng thái trước và sau trên chính sổ cộng thêm sự kiện giả định, mô tả cả hai, và chỉ ghi khi lần gửi sau mang cờ xác nhận.

## Considered Options

- Chỉ chặn trong cửa sổ ngắn sau mỗi lần đổi vốn (không ghi trần cứng trong 24 giờ): bị loại. Trần chạm qua `closeTrade` phải được ghi ngay, và một khoảng mù 24 giờ là cửa sau rộng hơn bản sửa có lý do.
- Bản sửa không giới hạn thời gian hoặc không giới hạn chiều: bị loại. Người dùng có thể "sửa" vốn ban đầu hay một lần nạp lên cao để gỡ một trần cứng thật.
- Tự tách một bản sửa vượt giới hạn thành bản sửa về 0 cộng một lần nạp/rút từ bây giờ: bị loại vì một lần lưu sinh hai dòng mà người dùng không chọn rõ; từ chối kèm khoảng hợp lệ đơn giản hơn và cũng đúng.
- Đỉnh vốn cộng/trừ đúng số tiền nạp/rút (thay vì nhân hệ số): bị loại. Rút tiền khi đang dưới đỉnh làm drawdown % xấu đi dù không có lệnh thua nào, nên rút tiền có thể tự khoá tài khoản.
- Xoá hoặc sửa dòng cũ khi gõ nhầm: bị loại, vì sổ phải giữ được dấu vết ai đổi gì, lúc nào, vì sao.
