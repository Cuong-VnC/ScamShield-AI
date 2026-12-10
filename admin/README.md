# Phần Admin

```text
admin/
  frontend/   # Frontend hiện có của nhóm, chuyển nguyên nội dung
  backend/    # BE Admin độc lập, dùng chung Supabase với Client
```

Frontend hiện có là prototype lưu báo cáo/quyết định trên trình duyệt.
Lần này chỉ chuyển vị trí; nhóm FE cần nối đăng nhập email và API Admin thật.
Không dùng tài khoản demo trong JavaScript làm xác thực backend.
Không thêm thư mục demo-admin của bản thử local trước đây.

Xem backend/README.md để chạy BE. Nhánh Backend của Client được giữ riêng.
Các file Docker/cấu hình cũ ở gốc repo không phải entrypoint BE Admin mới;
chạy từ admin/backend theo hướng dẫn, không dùng Dockerfile cũ ở gốc.
