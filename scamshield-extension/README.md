# ScamShield-AI — Extension cho Chrome

Extension tự động kiểm tra mọi trang web bạn mở bằng cùng mô hình AI với
website ScamShield-AI — **không cần bấm kiểm tra**. Mở link lừa đảo là có
cảnh báo ngay trên trang.

## Cài đặt

**Cách 1 — Tải từ website (khuyên dùng):** mở website ScamShield-AI, bấm
nút **"Tải extension"** ở trang chính để tải file `scamshield-extension.zip`,
giải nén, rồi làm theo cách 2 từ bước 2.

**Cách 2 — Cài từ mã nguồn:**

1. Mở Chrome, vào `chrome://extensions`.
2. Bật **Developer mode** (góc trên bên phải).
3. Bấm **Load unpacked** và chọn thư mục `extension/` trong repo này.

Để cập nhật sau khi có bản mới: tải zip mới, giải nén đè lên thư mục cũ,
rồi bấm nút **Reload** (↻) của extension ở `chrome://extensions`.

## Cách hoạt động

- **Kiểm tra chủ động:** mỗi khi bạn mở xong một trang web, extension tự
  gửi URL đó tới API (`POST /predict`) để kiểm tra. Bạn không cần mở
  extension hay bấm gì cả.
- **Badge trên icon:** ✓ xanh lá = An toàn, ! vàng = Nghi ngờ, ! đỏ =
  Nguy hiểm, ✕ xám = Tên miền không tồn tại, ? xám = chưa kiểm tra được
  (lỗi mạng / máy chủ chậm — **không bao giờ hiện An toàn khi lỗi**).
- **Banner cảnh báo:** trang Nguy hiểm (đỏ) hoặc Nghi ngờ (vàng) sẽ hiện
  thanh cảnh báo ở đầu trang, kèm link "Xem chi tiết" mở đầy đủ kết quả
  trên website. Bấm ✕ để đóng (không hiện lại cho link đó trong phiên này).
- **Thông báo:** trang Nguy hiểm còn hiện thông báo hệ thống của Chrome.
- **Popup (gọn):** bấm icon extension để xem kết quả của tab hiện tại
  (mức độ rủi ro %, lý do chính, nguồn kết luận) — không hiện ô URL nữa.
  Dưới kết quả chỉ còn 1 hàng 3 icon: ↻ **Kiểm tra lại** (kiểm tra lại
  bỏ qua cache), 🚩 **Báo cáo** (mở ô báo cáo), ↗ **Xem đầy đủ** (mở
  kết quả đầy đủ trên website).
- **Báo cáo URL (v1.1.0):** bấm nút cờ 🚩 để mở ô báo cáo — nhập lý do
  rồi bấm **Gửi báo cáo**, extension gọi `POST /api/reports` với
  `{ url, reason }` (Client, không cần đăng nhập). Trạng thái ban đầu
  là pending, Admin duyệt sau. Mỗi URL chỉ báo cáo lại sau 24 giờ (giới
  hạn tần suất). Lưu ý: endpoint này có trong cấu trúc API nhưng chưa có
  trên backend đang chạy — nếu máy chủ trả 404 thì popup báo rõ là chưa
  hỗ trợ, không im lặng.
- **Cache:** kết quả mỗi URL được lưu 24 giờ — mở lại link đã kiểm tra thì
  hiện ngay, không gọi API lại.
- **Bỏ qua:** trang nội bộ của trình duyệt (`chrome://`…), trang
  extension, và chính website ScamShield-AI không được kiểm tra.
- **Máy chủ miễn phí:** API chạy trên Render free tier nên lần gọi đầu sau
  một lúc không dùng có thể mất tới 90 giây (máy chủ đang khởi động lại).
  Trong lúc chờ, badge hiện "…" màu xám.

Kết luận của extension dùng **cùng logic** với website
(`verdictClassOf()` copy y nguyên từ `frontend/script.js`), nên cùng một
URL thì extension và website cho cùng một kết luận.

## Quyền extension xin (và vì sao)

| Quyền | Dùng để làm gì |
| --- | --- |
| `tabs` | Đọc URL của tab hiện tại để kiểm tra và hiển thị trong popup. |
| `storage` | Lưu cache kết quả 24h và kết quả từng tab (chỉ trên máy bạn). |
| `notifications` | Hiện cảnh báo khi mở trang Nguy hiểm. |
| `scripting` | (Dự phòng cho các thao tác với tab sau này; hiện chưa dùng gọi trực tiếp.) |
| `webNavigation` | Nhận biết khi bạn chuyển sang trang mới để kiểm tra ngay. |
| `https://scamshield-ai-be.onrender.com/*` | Gọi API kiểm tra và báo cáo của ScamShield-AI. |
| `<all_urls>` | Chèn banner cảnh báo vào trang Nguy hiểm / Nghi ngờ. |

Extension **không thu thập, không gửi đi đâu khác** ngoài URL của trang bạn
đang mở tới API kiểm tra của ScamShield-AI. Không có tài khoản, không theo
dõi lịch sử duyệt web của bạn.

## Cấu hình

`config.js` giữ 2 địa chỉ dùng chung:

- `API_BASE` — API kiểm tra (mặc định `https://scamshield-ai-be.onrender.com`,
  backend mới theo cấu trúc API ScamShield-AI: `POST /predict`,
  `POST /api/reports`, `GET /domain-info`, `GET /stats`, `GET /health`).
- `SITE_URL` — website ScamShield-AI (mặc định
  `https://kiemtratenmien.vercel.app` — **đổi thành domain Vercel
  thật nếu khác**).

## Lịch sử phiên bản

- **v1.1.5** — Đồng nhất với website live: header popup đổi sang nền
  trắng như `.topbar` của website (chữ Navy, "-AI" Royal Blue, logo
  khiên không ô nền, viền dưới + bóng mờ); token màu/border copy theo
  CSS live (`--line` #E3E8F2, `--muted` #4B5563, `--ink-2` #33415C);
  nút Gửi báo cáo thành nền đỏ đặc như `.btn-report` của website; font
  ưu tiên "Be Vietnam Pro" như website.
- **v1.1.4** — Logo ở header popup có nền trắng bo tròn để khiên Royal
  Blue nổi trên nền header Navy.
- **v1.1.3** — Icon render lại trực tiếp từ code SVG gốc của logo website
  (khiên Royal Blue #1E40AF, vòng tròn opacity 0.55, chấm + nét quét),
  sắc nét hơn bản crop từ ảnh PNG trước. File gốc `icons/logo.svg` giữ
  trong thư mục `icons/` để lần sau sửa icon chỉ cần render lại (không
  đưa vào zip vì extension không cần nó để chạy).
- **v1.1.2** — Tối giản popup: bỏ ô hiển thị URL, ô báo cáo ẩn mặc định
  (bấm nút cờ 🚩 để mở), 2 nút to "Kiểm tra lại" / "Xem đầy đủ trên
  website" đổi thành hàng 3 icon gọn (↻ 🚩 ↗). Chức năng giữ nguyên.
- **v1.1.1** — Icon khiên lấy từ logo website (Royal Blue #1E40AF).
  Đổi toàn bộ bộ màu sang bảng màu ScamShield-AI: màu chính Royal Blue
  #1E40AF, chữ/tiêu đề Navy #17264F, nền phụ Soft White #F5F7FC; trạng
  thái Safe #0F7A4A, Warning #A35400, Danger #C8102E (cũng là màu nút
  báo cáo). Các màu nền nhạt là tông nhạt của màu gốc; màu xám "chưa rõ"
  dùng #5B6B8C (bảng màu không có màu xám).
- **v1.1.0** — Đổi sang backend mới theo cấu trúc API ScamShield-AI
  (`scamshield-ai-be.onrender.com`: `POST /predict`, `GET /domain-info`,
  `GET /stats`, `GET /health`). Thêm tính năng báo cáo URL tới Admin
  (`POST /api/reports`, không cần đăng nhập, mỗi URL 24 giờ báo cáo lại
  1 lần). Admin (đăng nhập, quản lý blacklist/whitelist, duyệt báo cáo,
  xem lịch sử quét và thống kê) chỉ có trên website, không có trong
  extension.
- **v1.0.0** — Kiểm tra chủ động, badge, banner, popup, cache 24h.

## Đóng gói lại sau khi sửa code

```bash
python3 extension/build_zip.py
# -> frontend/scamshield-extension.zip (commit cả code lẫn zip)
```

## File trong thư mục này

| File | Vai trò |
| --- | --- |
| `manifest.json` | Khai báo extension (Manifest V3). |
| `config.js` | Địa chỉ API + website dùng chung. |
| `background.js` | Service worker: kiểm tra chủ động, cache, badge, thông báo. |
| `popup.html` / `popup.js` / `popup.css` | Cửa sổ popup khi bấm icon. |
| `content.js` | Banner cảnh báo chèn vào trang. |
| `icons/` | Icon khiên render trực tiếp từ `logo.svg` (code SVG gốc của website, Royal Blue #1E40AF; vòng tròn trong opacity 0.55), 16/32/48/128px, nền trong suốt. |
| `build_zip.py` | Script đóng gói zip cho website. |
