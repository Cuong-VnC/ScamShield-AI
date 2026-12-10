# Backend Admin độc lập

## Chạy local

Từ gốc repo:

```powershell
cd admin/backend
python -m pip install -r requirements.txt
Copy-Item .env.example .env
# Điền cấu hình server vào .env, không đưa key lên FE hoặc Git.
python -m uvicorn app.main:app --host 127.0.0.1 --port 8001
```

Swagger: http://localhost:8001/docs . Hoặc từ gốc repo chạy:
`python -m uvicorn app.main:app --app-dir admin/backend --port 8001`.

.env ở admin/backend/.env. Biến môi trường server được ưu tiên. Điền
SUPABASE_URL, SUPABASE_KEY và SUPABASE_SERVICE_ROLE_KEY của project
sozjzhknreryhdxyohfd; bật SCAMSHIELD_ADMIN_RULES_ENABLED=true khi schema sẵn sàng.
SCAMSHIELD_CORS_ORIGINS là các origin FE thật, cách nhau bằng dấu phẩy;
thêm origin local nếu mở giao diện bằng server local khác. Không đưa server key vào FE.

## Code và API

- app/main.py: FastAPI, CORS, error handlers và middleware.
- app/api.py: 13 API /api/admin/*: auth/login, auth/refresh, auth/logout, me;
  GET/POST url-lists, PATCH/DELETE url-lists/{rule_id}; GET reports,
  PATCH reports/{report_id}; GET scans, GET scans/{scan_id}; GET stats.
- app/auth.py: xác thực Supabase, role Admin, is_active.
- app/store.py: Supabase HTTP phía server.
- app/url_rules.py: chuẩn hóa URL và tra blacklist/whitelist.
- app/protection.py: giới hạn request/body, lỗi an toàn.
- app/config.py: đọc .env của backend độc lập.
- supabase/migrations/: schema dùng chung, không tự chạy lúc khởi động.

Login dùng email/mật khẩu; refresh dùng refresh_token. Các API Admin còn lại
cần Bearer token của role=admin, is_active=true. Không có đăng ký Admin công khai.
/health chỉ báo service Admin, không kiểm tra model AI. Có /docs và /openapi.json.

## Quan hệ với Client

BE Client chạy riêng, không đăng ký router Admin vào app Client nữa.
Client POST /api/reports vào backend Client, lưu scamshield_reports trong
Supabase chung. Admin đọc và xử lý chính bảng đó. App Admin này không có
/predict, /domain-info, /stats công khai hoặc POST /api/reports.
FE Admin gọi BE Admin; FE Client gọi BE Client.

Admin duyệt blacklist ghi scamshield_url_rules. Nhánh khác không tự nối AI:
Client cần tra bảng rule trước AI và ghi scamshield_scans cho Admin xem log.
Lần này không sửa code Client trên nhánh Backend. Client không đăng nhập,
lịch sử cá nhân vẫn lưu localStorage, không đồng bộ lịch sử trình duyệt.

## Database

Dùng project chung hiện tại; không drop bảng hoặc xóa dữ liệu.
Với project mới, chạy trong SQL Editor theo thứ tự:
1. supabase/migrations/20261207_admin_contract.sql
2. supabase/migrations/20261207_anonymous_client.sql
Migration giữ quyền Admin cũ khi đã có, không tự cấp Admin cho user mới.

Không có .env, secret key, tests hoặc FE demo trong phần BE được push.
Tests được thực hiện local trước push.
