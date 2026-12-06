# Vận hành ScamShield-AI

Cách deploy, kiểm tra, giám sát và các bước cần quyền quản trị.

| Thành phần | Địa chỉ | Nơi quản lý |
| --- | --- | --- |
| Web | https://gaost25uytingiare.vercel.app/ | Vercel |
| API | https://scamshield-ai-be.onrender.com | Render |
| Dữ liệu | Supabase | Supabase Dashboard |

## 1. Deploy từ `main` (D-02)

Chỉ làm sau khi `main` đã chứa bản đang chạy (D-01) và CI trên `main` xanh.

1. Ghi lại nhánh và commit đang deploy trên Render và Vercel (để quay lại khi cần).
2. **Render** → service → Settings:
   - Branch: `main`; Root Directory: để trống.
   - Build Command: `pip install -r requirements.txt`
   - Start Command: `uvicorn backend.src.main:app --host 0.0.0.0 --port $PORT`
   - Health Check Path: `/health`
   - Environment: `PYTHON_VERSION=3.11.9`, giữ nguyên các key đang có. `ALLOWED_ORIGINS` chỉ cần đặt khi web đổi
     domain. Không cần đặt `FORWARDED_ALLOW_IPS`.
3. **Vercel** → project `gaost25uytingiare` → Settings → Git: Production Branch `main`; Root Directory `frontend`;
   không có build command.
4. Kiểm tra:

```bash
curl -s https://scamshield-ai-be.onrender.com/health          # models_loaded: true
curl -s -X POST https://scamshield-ai-be.onrender.com/predict \
  -H 'Content-Type: application/json' -d '{"url":"https://www.google.com"}'
# CORS: dòng đầu in ra access-control-allow-origin, lệnh sau không in gì
curl -s -D - -o /dev/null https://scamshield-ai-be.onrender.com/health \
  -H 'Origin: https://gaost25uytingiare.vercel.app' | grep -i allow-origin
curl -s -D - -o /dev/null https://scamshield-ai-be.onrender.com/health \
  -H 'Origin: https://evil.example' | grep -i allow-origin
```

   Mở web, quét một link và xác nhận có kết quả từ model AI.

5. **Rate limit theo IP (B-02):** từ máy A chạy lệnh dưới đây tới khi thấy `429`, rồi chạy một lần từ mạng khác
   (ví dụ 4G); máy thứ hai phải **không** nhận `429`.

```bash
for i in $(seq 1 40); do curl -s -o /dev/null -w '%{http_code} ' https://scamshield-ai-be.onrender.com/domain-info; done
```

Quay lại bản cũ: Render → Deploys → *Rollback* ở bản trước; Vercel → Deployments → *Promote to Production* bản trước.

## 2. Giới hạn truy cập API (B-01, B-02)

- **CORS:** chỉ web chính thức và `http://localhost` / `http://127.0.0.1` (cổng bất kỳ). Thêm domain bằng
  `ALLOWED_ORIGINS` (cách nhau bởi dấu phẩy; khi đặt biến này phải ghi cả domain chính). Bản preview của Vercel và
  web cũ không gọi được API. Mở `index.html` trực tiếp bằng `file://` cũng không gọi được: hãy dùng
  `python -m http.server`.
- CORS chỉ chặn trình duyệt, không chặn `curl` hay script. Chống spam là việc của rate limit.
- **Rate limit** cho `/predict` và `/domain-info`: mỗi IP dồn được 15 lượt, hồi 30 lượt/phút.
- Trên Render, IP lấy từ header `CF-Connecting-IP` do Cloudflare gắn. Không dùng `X-Forwarded-For` vì client tự
  chèn được giá trị vào đầu danh sách. Thiếu hoặc sai header thì dùng chung một nhóm (30 lượt, hồi 180/phút).
- Kiểm tra ngày 29/11/2026: gửi `CF-Connecting-IP` giả tới `/health` bị trả 403 (`error code: 1000`),
  không tới được server.
- Cách này dựa vào việc mọi request tới Render đều đi qua Cloudflare. Render không có tài liệu chính thức cam kết
  điều đó, nên hãy chạy bước kiểm tra 2 IP ở mục 1 sau mỗi lần đổi hạ tầng.

## 3. Cold start (D-05)

Đo ngày 29/11/2026: request đầu sau khi server ngủ mất **122 s**, request ngay sau đó **0,3 s**. Đo lại ngày
06/12/2026 (chưa có dịch vụ ping nào chạy): vẫn **122 s**.
Mục tiêu: lần quét đầu < 10 s trong giờ dùng thật.

- `.github/workflows/keep-render-warm.yml` ping `/health` mỗi 10 phút. Lịch chỉ chạy trên `main` và GitHub có thể
  trễ, nên không đủ một mình.
- Thêm dịch vụ ping ngoài (cần tài khoản): UptimeRobot → *Add New Monitor* → HTTP(s), URL
  `https://scamshield-ai-be.onrender.com/health`, chu kỳ 5 phút.
- Sau khi bật ít nhất 1 giờ, không dùng web 20 phút rồi đo và ghi vào đây:

```bash
curl -s -o /dev/null -w '%{http_code} %{time_total}s\n' https://scamshield-ai-be.onrender.com/health
```

- Gói Render miễn phí có giới hạn số giờ chạy mỗi tháng cho cả workspace. Giữ một service thức cả tháng dùng gần
  hết hạn mức; kiểm tra trang Billing.

## 4. Giám sát và xem log (D-06)

- `.github/workflows/uptime.yml` chạy `scripts/uptime_check.sh` mỗi 10 phút: web phải trả 200, `/health` phải có
  `models_loaded=true` (thử 3 lần). Lỗi thì mở issue nhãn `uptime`; hoạt động lại thì tự đóng.
- Nhận email: repo → *Watch* → *All Activity* (hoặc Custom → Issues).
- Discord (tuỳ chọn): tạo webhook cho kênh, thêm vào repo secret `DISCORD_WEBHOOK_URL`.
- Chạy thử: tab Actions → *Uptime monitor* → *Run workflow* (chỉ hiện sau khi file có trên `main`).
- Nên thêm monitor web và `/health` trên UptimeRobot (mục 3), bật cảnh báo email, vì lịch GitHub có thể trễ.
- **Log Render:** Dashboard → service → *Logs*. Mỗi lỗi API trả về `request_id`; tìm chuỗi đó trong log. Log không
  ghi URL người dùng gửi. Các sự kiện thường gặp: `model_load_failed`, `prediction_failed`,
  `supabase_lookup_failed`, `request ... status=`.

## 5. Branch protection cho `main` (D-04)

Cần quyền **admin** (chủ repo). Chỉ bật sau khi CI đã có trên `main`, nếu không mọi PR sẽ bị chặn.

```bash
gh api -X POST repos/Cuong-VnC/ScamShield-AI/rulesets --input .github/rulesets/main-protection.json
```

Quy tắc: bắt buộc PR, 3 job CI phải xanh, cấm force-push và xoá nhánh. Số người duyệt bắt buộc là 0.

## 6. Tên miền và web cũ (D-07)

- Đề xuất: dùng tiếp `gaost25uytingiare.vercel.app`; chỉ mua tên miền riêng khi nhóm quyết định công bố rộng.
- `kiemtratenmien.vercel.app` vẫn chạy bản cũ. Chủ project chọn một trong hai:
  - Xoá project trên Vercel; hoặc
  - Giữ link cũ và chuyển hướng: deploy vào project đó một thư mục chỉ có `vercel.json`:

```json
{ "redirects": [ { "source": "/(.*)", "destination": "https://gaost25uytingiare.vercel.app/", "permanent": false } ] }
```

  Đổi `permanent` thành `true` khi đã chắc chắn, vì trình duyệt nhớ chuyển hướng vĩnh viễn.
- Tên miền riêng: Vercel → Project → Settings → Domains, làm theo bản ghi DNS Vercel hiển thị. Sau đó cập nhật
  `ALLOWED_ORIGINS` trên Render, README và biến repo `WEB_URL`.

## 7. SQL thống kê trên Supabase (D-08)

File: `supabase/proposals/scamshield_stored_stats_reviewed.sql`.

Đã chạy thử ngày 29/11/2026 trên PostgreSQL 16 local với bảng giả 1.040.984 + 650.000 dòng: chạy thành công; vai
trò `anon` gọi hàm được (130 ms, giới hạn thử 3 s) và không đọc trực tiếp được bảng; `authenticated` và
`service_role` không được gọi hàm. Chạy lần hai báo lỗi `already exists` và không thay đổi gì. Bảng giả không có
đủ cột, index và policy như bản thật; Supabase gói miễn phí cũng có thể đếm chậm hơn.

1. SQL Editor (quyền owner) → dán toàn bộ file → Run.
2. Kiểm tra bằng đoạn `BEGIN; SET LOCAL ROLE anon; ...` ở cuối file.
3. Render phải có `SUPABASE_URL` và `SUPABASE_KEY` loại publishable/anon; để `SCAMSHIELD_STATS_V1_CONFIRMED=false`.
4. Sau tối đa 10 phút (cache): `curl https://scamshield-ai-be.onrender.com/stats` trả `"status":"available"`.
   Ngày 29/11/2026 endpoint đang trả `"unavailable"`.

## 8. Kiểm thử tải (Q-05)

Script: `tests/load_predict.py`. Kết quả ngày 29/11/2026, **chạy local trên Windows, máy 12 luồng CPU**, model
thật, 3 lượt mỗi người dùng, mỗi người một IP giả, không cấu hình Supabase:

| Người dùng đồng thời | Lượt | 200 | 503 | p50 (s) | p95 (s) |
| --- | --- | --- | --- | --- | --- |
| 1 | 3 | 3 | 0 | 1,88 | 2,33 |
| 4 | 12 | 12 | 0 | 1,78 | 4,48 |
| 5 | 15 | 12 | 3 | 2,17 | 6,56 |
| 10 | 30 | 12 | 18 | 1,92 | 4,84 |
| 20 | 60 | 12 | 48 | 2,05 | 5,53 |

Thời gian chỉ tính các lượt 200. Mỗi người dùng gửi lượt kế tiếp ngay khi nhận trả lời, nên lượt bị 503 dồn
dập hơn người dùng thật.

- RAM tiến trình đạt đỉnh khoảng **502 MB**; Render free có 512 MB. Số đo trên Windows, Linux có thể khác, nhưng
  gần như không còn dư.
- Mỗi lượt tốn khoảng **1,1 giây CPU** (đo 15 lượt tuần tự). Render free chỉ có 0,1 CPU, nên **ước tính** trên đó
  chậm hơn nhiều lần so với bảng trên.
- Quá 4 lượt cùng lúc thì server trả 503 ngay, đúng thiết kế.

Đề xuất, theo thứ tự: (1) cache kết quả theo URL (B-03); (2) giao diện tự thử lại khi nhận `SERVER_BUSY` theo
`Retry-After`; (3) nếu cần phục vụ hơn 4 người cùng lúc, nâng gói Render (thêm CPU và RAM) trước khi tăng số slot.

**Đo trên Render free ngày 06/12/2026** (server đã thức, 1 lượt mỗi người dùng, nghỉ 60 s giữa các mức, mọi lượt
đi từ cùng một máy):

| Người dùng đồng thời | Lượt | 200 | 503 | 429 | p50 (s) | p95 (s) |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | 1 | 0 | 0 | 5,70 | 5,70 |
| 5 | 5 | 4 | 1 | 0 | 7,77 | 8,28 |
| 10 | 10 | 4 | 6 | 0 | 6,81 | 7,45 |

- Mỗi lượt quét mất khoảng 6–8 s, chậm hơn local khoảng 3 lần. Mẫu nhỏ (16 lượt), chỉ nên coi là số tham khảo.
- Tối đa 4 lượt được phục vụ cùng lúc, phần còn lại nhận 503 ngay, giống kết quả local. Không có lượt nào lỗi
  hay hết thời gian chờ; server không khởi động lại trong lúc đo.
- Không đo được RAM từ bên ngoài: xem ở Render → service → *Metrics*.
- Kết luận cấu hình: giữ 4 slot trên gói free; ba đề xuất ở trên không đổi.

Đo lại (chạy ngoài giờ dùng, không dùng `--fake-ips`; sau khi B-02 được deploy, một máy bị 429 sau 15 lượt):

```bash
python tests/load_predict.py --base https://scamshield-ai-be.onrender.com --users 1 5 10 --requests 1 --pause 60
```
