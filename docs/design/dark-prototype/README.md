# Chế độ tối của giao diện mới

Nhánh `fe/dark-mode`. Người dùng đã duyệt tông màu ở bản thử; tài liệu này mô tả bản mở rộng ra mọi màn của nhóm `(light)`.

## Cách hoạt động

- **Mặc định là sáng.** Tối chỉ khi người dùng bấm nút "Tối" ở thanh trên; lựa chọn lưu trong `localStorage` (khoá `lt-theme`). Chưa theo `prefers-color-scheme`.
- **Lớp biến.** `src/styles/light-dark.css` chỉ gán lại biến `--lt-*` dưới `.lt-theme[data-theme="dark"] .lt-root`. Không quy tắc nào bị ghi đè; `--tm-*` trỏ sẵn vào `--lt-*`. Thêm màu mới: khai biến ở `light.css`, gán lại ở `light-dark.css`.
- **Phạm vi.** Thuộc tính `data-theme` nằm trên lớp bọc `.lt-theme` trong `src/app/(light)/layout.tsx`. Trang chủ, `/privacy`, `/terms` và màn đăng nhập nằm ngoài lớp bọc nên không đổi.
- **Biểu đồ.** Nến, khối lượng, lưới, đường MA, vùng vào và cắt lỗ là SVG đọc màu qua `var(--…)`, nên đổi ngay khi đổi chế độ, không cần tải lại.

## Không nháy sáng khi tải

Cách chọn: một thẻ `<script>` nội tuyến đứng đầu lớp bọc `.lt-theme`, ngoài `Suspense`. Trình duyệt chạy nó đồng bộ trước khi vẽ khung chờ lẫn khung thật; nó đọc `localStorage` và đặt `data-theme` lên phần tử bọc.

Vì sao không dùng cookie đọc ở server: với `cacheComponents`, đọc `cookies()` trong layout buộc phần đó thành động theo từng yêu cầu và phải nằm trong `Suspense`; khung chờ (vẽ trước) sẽ không biết chế độ và vẫn nháy sáng. Cách script không đọc gì ở server, nên **không đổi gì về cache** của các màn.

Hệ quả cần biết:
- Lựa chọn theo từng trình duyệt, không theo tài khoản: đổi máy thì phải bấm lại.
- React không chạy lại thẻ script khi vào nhóm `(light)` bằng điều hướng phía client (ví dụ ngay sau đăng nhập). `ThemeSync` áp lại lựa chọn trong `useLayoutEffect`, tức trước lần vẽ.
- Phần tử bọc có `suppressHydrationWarning` vì thuộc tính do script đặt.
- Nếu sau này thêm CSP cấm script nội tuyến thì thẻ này cần nonce. Hiện dự án không có CSP.

Đã kiểm: trong HTML server trả về, thẻ script đứng trước `.lt-root`. Chưa kiểm bằng mắt trên production, và chưa kiểm đường "đăng nhập rồi vào thẳng màn tối".

## Tương phản

### Chữ (45 cặp, thấp nhất 4,55:1)

Tính theo công thức WCAG 2 từ mã màu trong `light-dark.css`.

| Chữ | Mã màu | Nền | Mã nền | Tương phản |
|---|---|---|---|---|
| chữ chính `--lt-ink` | `#f5f5f7` | nền | `#0f1011` | 17,49:1 |
| chữ chính `--lt-ink` | `#f5f5f7` | thẻ | `#2e2e2e` | 12,47:1 |
| chữ chính `--lt-ink` | `#f5f5f7` | nền chìm | `#262727` | 13,76:1 |
| chữ chính `--lt-ink` | `#f5f5f7` | rê chuột | `#3f4041` | 9,54:1 |
| chữ chính `--lt-ink` | `#f5f5f7` | nền nhấn | `#2b3552` | 11,12:1 |
| chữ phụ `--lt-ink-2` | `#c4c4c6` | nền | `#0f1011` | 10,94:1 |
| chữ phụ `--lt-ink-2` | `#c4c4c6` | thẻ | `#2e2e2e` | 7,80:1 |
| chữ phụ `--lt-ink-2` | `#c4c4c6` | nền chìm | `#262727` | 8,60:1 |
| chữ phụ `--lt-ink-2` | `#c4c4c6` | rê chuột | `#3f4041` | 5,97:1 |
| chữ mờ `--lt-muted` | `#adadae` | nền | `#0f1011` | 8,49:1 |
| chữ mờ `--lt-muted` | `#adadae` | thẻ | `#2e2e2e` | 6,06:1 |
| chữ mờ `--lt-muted` | `#adadae` | nền chìm | `#262727` | 6,68:1 |
| chữ mờ `--lt-muted` | `#adadae` | rê chuột | `#3f4041` | 4,63:1 |
| liên kết `--lt-accent-ink` | `#a9c6ff` | nền | `#0f1011` | 11,07:1 |
| liên kết `--lt-accent-ink` | `#a9c6ff` | thẻ | `#2e2e2e` | 7,89:1 |
| liên kết `--lt-accent-ink` | `#a9c6ff` | nền chìm | `#262727` | 8,71:1 |
| liên kết `--lt-accent-ink` | `#a9c6ff` | rê chuột | `#3f4041` | 6,04:1 |
| liên kết `--lt-accent-ink` | `#a9c6ff` | nền nhấn | `#2b3552` | 7,04:1 |
| tăng `--lt-up` | `#5fd698` | nền | `#0f1011` | 10,48:1 |
| tăng `--lt-up` | `#5fd698` | thẻ | `#2e2e2e` | 7,47:1 |
| tăng `--lt-up` | `#5fd698` | nền chìm | `#262727` | 8,24:1 |
| tăng `--lt-up` | `#5fd698` | rê chuột | `#3f4041` | 5,72:1 |
| tăng `--lt-up` | `#5fd698` | nền tăng | `#1c3a2b` | 6,84:1 |
| giảm `--lt-down` | `#ff8a80` | nền | `#0f1011` | 8,34:1 |
| giảm `--lt-down` | `#ff8a80` | thẻ | `#2e2e2e` | 5,95:1 |
| giảm `--lt-down` | `#ff8a80` | nền chìm | `#262727` | 6,56:1 |
| giảm `--lt-down` | `#ff8a80` | rê chuột | `#3f4041` | 4,55:1 |
| giảm `--lt-down` | `#ff8a80` | nền giảm | `#4a2320` | 5,93:1 |
| cảnh báo `--lt-warn` | `#f2c063` | nền | `#0f1011` | 11,33:1 |
| cảnh báo `--lt-warn` | `#f2c063` | thẻ | `#2e2e2e` | 8,08:1 |
| cảnh báo `--lt-warn` | `#f2c063` | nền chìm | `#262727` | 8,91:1 |
| cảnh báo `--lt-warn` | `#f2c063` | rê chuột | `#3f4041` | 6,18:1 |
| cảnh báo `--lt-warn` | `#f2c063` | nền cảnh báo | `#40310f` | 7,51:1 |
| giá tham chiếu | `#e8c85a` | thẻ | `#2e2e2e` | 8,30:1 |
| giá tham chiếu | `#e8c85a` | nền chìm | `#262727` | 9,16:1 |
| giá trần | `#cda6ff` | thẻ | `#2e2e2e` | 6,79:1 |
| giá trần | `#cda6ff` | nền chìm | `#262727` | 7,49:1 |
| giá sàn | `#7cc0f5` | thẻ | `#2e2e2e` | 6,93:1 |
| giá sàn | `#7cc0f5` | nền chìm | `#262727` | 7,64:1 |
| chữ thanh bên | `#b4b4b6` | thanh bên | `#090a0b` | 9,57:1 |
| chữ thanh bên | `#b4b4b6` | thẻ | `#2e2e2e` | 6,56:1 |
| chữ thanh bên mờ | `#9f9fa0` | thanh bên | `#090a0b` | 7,49:1 |
| chữ nút chính | `#000000` | nút chính | `#ffffff` | 21,00:1 |
| chữ nút chính | `#000000` | nút chính rê chuột | `#cacaca` | 12,81:1 |
| chữ nút nguy hiểm | `#000000` | nút nguy hiểm | `#ff8a80` | 9,20:1 |

"Rê chuột" chỉ xuất hiện khi con trỏ nằm trên hàng hoặc nút.

### Đo trên trang thật

Ngoài bảng trên, một đoạn script duyệt mọi đoạn chữ đang hiển thị trên từng màn, lấy màu chữ và màu nền đã tính của trình duyệt rồi tính tỷ lệ. Kết quả: 56 cấu hình (14 màn × sáng/tối × 1280/375px) cùng các ngăn kéo, 5.140 đoạn chữ, **không cặp nào dưới 4,5:1**, không màn nào tràn ngang, không lỗi console. Giới hạn của phép đo: bỏ qua `opacity` của phần tử và chữ nằm trong SVG; dữ liệu là dữ liệu mẫu nên trạng thái nào không có trong mẫu thì chưa được đo.

### Thành phần giao diện (bản tối, thấp nhất 3,34:1)

| Thành phần | Mã màu | Nền | Mã nền | Tương phản |
|---|---|---|---|---|
| Viền ô nhập và nút `--lt-line-strong` | `#7d7e7f` | thẻ | `#2e2e2e` | 3,34:1 |
| Viền ô nhập và nút `--lt-line-strong` | `#7d7e7f` | nền | `#0f1011` | 4,68:1 |
| Viền ô nhập và nút `--lt-line-strong` | `#7d7e7f` | nền chìm | `#262727` | 3,68:1 |
| Vòng focus `--lt-accent` | `#ffffff` | nền | `#0f1011` | 19,05:1 |
| Vòng focus `--lt-accent` | `#ffffff` | thẻ | `#2e2e2e` | 13,58:1 |
| Vòng focus `--lt-accent` | `#ffffff` | rê chuột | `#3f4041` | 10,39:1 |
| Vòng focus thanh bên | `#ffffff` | thanh bên | `#090a0b` | 19,81:1 |
| Nút chính (nền nút so với nền quanh) | `#ffffff` | nền | `#0f1011` | 19,05:1 |
| Nút chính (nền nút so với nền quanh) | `#ffffff` | thẻ | `#2e2e2e` | 13,58:1 |
| Đường MA20 `--lt-chart-ma20` | `#a9c6ff` | thẻ | `#2e2e2e` | 7,89:1 |
| Đường MA50 `--lt-chart-ma50` | `#c4c4c6` | thẻ | `#2e2e2e` | 7,80:1 |
| Nến tăng | `#5fd698` | thẻ | `#2e2e2e` | 7,47:1 |
| Nến giảm | `#ff8a80` | thẻ | `#2e2e2e` | 5,95:1 |
| Viền thẻ `--lt-line` (trang trí) | `#3f4041` | nền | `#0f1011` | 1,83:1 |
| Viền thẻ `--lt-line` (trang trí) | `#3f4041` | thẻ | `#2e2e2e` | 1,31:1 |

Viền thẻ là trang trí: thẻ tách khỏi nền bằng bậc màu, không phải bằng viền, nên không áp ngưỡng 3:1.

### Bản sáng

| Thành phần (bản sáng) | Cặp màu | Tương phản |
|---|---|---|
| Vòng focus `--lt-accent` | `#1d4ed8` trên `#ffffff` | 6,70:1 |
| Vòng focus `--lt-accent` | `#1d4ed8` trên `#f4f5f7` | 6,14:1 |
| Vòng focus thanh bên | `#8fb0ff` trên `#0e1726` | 8,40:1 |
| Viền ô nhập và nút `--lt-line-strong` | `#cbd1da` trên `#ffffff` | 1,54:1 |

Viền ô nhập và nút của bản sáng (`#cbd1da` trên trắng) **không đạt 3:1**. Có từ trước, không do chế độ tối. Chưa sửa vì sẽ đổi diện mạo mọi nút và ô nhập của bản sáng đã duyệt; cần người quyết.

## Ảnh chụp

78 ảnh JPEG, chụp trên trang xem thử với **dữ liệu mẫu**, không phải số thật. Ảnh KHÔNG nằm trong git (5,7 MB; `.gitignore` chặn `*.jpg` và `*.png` của thư mục này): chúng chỉ có trên máy đã chụp. Tên tệp dưới đây để đối chiếu.

| Màn | Sáng 1280 | Sáng 375 | Tối 1280 | Tối 375 |
|---|---|---|---|---|
| Hôm nay | `today-light-1280.jpg` | `today-light-375.jpg` | `today-dark-1280.jpg` | `today-dark-375.jpg` |
| Thiết lập | `setups-light-1280.jpg` | `setups-light-375.jpg` | `setups-dark-1280.jpg` | `setups-dark-375.jpg` |
| Trang mã | `symbol-light-1280.jpg` | `symbol-light-375.jpg` | `symbol-dark-1280.jpg` | `symbol-dark-375.jpg` |
| Sổ lệnh | `book-light-1280.jpg` | `book-light-375.jpg` | `book-dark-1280.jpg` | `book-dark-375.jpg` |
| Đấu trường | `arena-light-1280.jpg` | `arena-light-375.jpg` | `arena-dark-1280.jpg` | `arena-dark-375.jpg` |
| Đấu trường · trang trận | `arena-battle-light-1280.jpg` | `arena-battle-light-375.jpg` | `arena-battle-dark-1280.jpg` | `arena-battle-dark-375.jpg` |
| Đấu trường · vận hành | `arena-ops-light-1280.jpg` | `arena-ops-light-375.jpg` | `arena-ops-dark-1280.jpg` | `arena-ops-dark-375.jpg` |
| Đấu trường · dòng thời gian | `arena-timeline-light-1280.jpg` | `arena-timeline-light-375.jpg` | `arena-timeline-dark-1280.jpg` | `arena-timeline-dark-375.jpg` |
| Đấu trường · hồ sơ tác tử | `arena-agent-light-1280.jpg` | `arena-agent-light-375.jpg` | `arena-agent-dark-1280.jpg` | `arena-agent-dark-375.jpg` |
| Cài đặt | `settings-light-1280.jpg` | `settings-light-375.jpg` | `settings-dark-1280.jpg` | `settings-dark-375.jpg` |
| Đăng video | `tiktok-light-1280.jpg` | `tiktok-light-375.jpg` | `tiktok-dark-1280.jpg` | `tiktok-dark-375.jpg` |
| Trang trạng thái (tham chiếu nội bộ) | `states-light-1280.jpg` | `states-light-375.jpg` | `states-dark-1280.jpg` | `states-dark-375.jpg` |
| Khung đang tải | `state-loading-light-1280.jpg` | `state-loading-light-375.jpg` | `state-loading-dark-1280.jpg` | `state-loading-dark-375.jpg` |
| Màn lỗi | `state-error-light-1280.jpg` | `state-error-light-375.jpg` | `state-error-dark-1280.jpg` | `state-error-dark-375.jpg` |

Ngăn kéo và hộp thoại (chỉ bản tối, 1280 và 375px):

- `arena-drawer-agent-dark-1280.jpg`
- `arena-drawer-agent-dark-375.jpg`
- `book-drawer-position-dark-1280.jpg`
- `book-drawer-position-dark-375.jpg`
- `book-drawer-stats-dark-1280.jpg`
- `book-drawer-stats-dark-375.jpg`
- `settings-modal-danger-dark-1280.jpg`
- `settings-modal-danger-dark-375.jpg`
- `setups-drawer-scan-dark-1280.jpg`
- `setups-drawer-scan-dark-375.jpg`
- `symbol-drawer-chart-dark-1280.jpg`
- `symbol-drawer-chart-dark-375.jpg`
- `today-drawer-index-dark-1280.jpg`
- `today-drawer-index-dark-375.jpg`
- `today-drawer-market-dark-1280.jpg`
- `today-drawer-market-dark-375.jpg`
- `today-drawer-near-dark-1280.jpg`
- `today-drawer-near-dark-375.jpg`
- `today-drawer-scan-dark-1280.jpg`
- `today-drawer-scan-dark-375.jpg`
- `today-drawer-setup-dark-1280.jpg`
- `today-drawer-setup-dark-375.jpg`

Ảnh toàn trang ở 375px có thanh điều hướng đáy nằm giữa trang vì nó dính vào khung nhìn.

## Sửa kèm

- Bảng "Thiết lập đủ điều kiện" (Hôm nay) và "Ứng viên đã lọc" (Thiết lập) tràn khỏi thẻ ở 1280px và bị cắt mép phải, ở cả bản sáng. Ở bề rộng 1101–1439px, đệm ngang của ô bảng thu lại và cột chữ được co hẹp hơn.
- Chữ băng lỗi bản sáng đổi từ `#7a231d` sang `#a32017` (dùng chung biến `--lt-down-ink`); bóng của khung chú giải biểu đồ dùng chung `--lt-shadow-pop`. Viền nút nguy hiểm ở Cài đặt đổi từ `#efc9c5` sang `#f0c4bf`. Ba thay đổi này rất nhỏ nhưng có thật ở bản sáng.
- Nút và mục điều hướng đổi màu êm trong 0,2 giây ở cả hai chế độ; tắt khi hệ điều hành yêu cầu giảm chuyển động.

## Chưa làm, chưa nhìn

- Chưa chạy với dữ liệu thật: máy cục bộ không nối được cơ sở dữ liệu, mọi ảnh là dữ liệu mẫu.
- Chưa mở bằng tay: ba hộp thoại của Sổ lệnh (ghi lệnh, đóng vị thế, sửa cắt lỗ), menu tài khoản, ô tìm mã khi có kết quả, các trang con `experiments`, `hof`, `human` của Đấu trường, các ngăn kéo còn lại của Thiết lập và Sổ lệnh.
- `error.tsx` và `loading.tsx` riêng của Thiết lập, Sổ lệnh, Đấu trường chưa chụp; chỉ chụp bản dùng chung.
- Tôi mới nhìn bằng mắt một phần số ảnh; phần còn lại dựa vào phép đo tự động.
