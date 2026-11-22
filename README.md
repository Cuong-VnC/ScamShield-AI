# ScamShield-AI

Web kiểm tra đường link lừa đảo (phishing) bằng model AI v8 (NN → XGBoost).

## Địa chỉ chính thức

| Thành phần | URL |
|---|---|
| Giao diện (Vercel, HTTPS) | https://gaost25uytingiare.vercel.app/ |
| Backend API (Render) | https://scamshield-ai-be.onrender.com — kiểm tra: [`/health`](https://scamshield-ai-be.onrender.com/health) |

`https://kiemtratenmien.vercel.app/` là bản thử nghiệm cũ, **không còn dùng** – mọi link chia sẻ dùng địa chỉ ở trên.

## Cấu trúc

```
backend/src/      FastAPI (main.py) – /predict, /health, /domain-info, /stats
backend/models/   7 file model v8 (nạp khi khởi động)
frontend/         web tĩnh (index.html, bao-cao.html, css/, js/)
supabase/         đề xuất SQL
```

## Chạy local

```bash
python -m venv .venv && . .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt                   # Python 3.11 (xem .python-version)
cp .env.example .env                              # điền key nếu có (không bắt buộc)
uvicorn backend.src.main:app --reload --port 8000
python -m http.server 5500 --directory frontend   # mở http://localhost:5500
```

Khi mở từ `localhost`, giao diện tự gọi `http://localhost:8000`; trên domain thật gọi Render
(`DEFAULT_API` trong [frontend/js/api.js](frontend/js/api.js)). Ghi đè tạm bằng `?api=https://...`, xoá bằng `?api=reset`.

## Docker

```bash
docker build -t scamshield-api .
docker run --rm -p 8000:8000 --env-file .env scamshield-api
curl http://localhost:8000/health        # {"status":"ok","models_loaded":true,...}
```

Image chỉ chứa `backend/` + `requirements.txt` (dùng `tensorflow-cpu`), chạy bằng user không phải root, có
`HEALTHCHECK`. Biến `PORT` được tôn trọng nên có thể deploy lên Render dạng Docker nếu cần. Không đưa `.env`
vào image – truyền key bằng `--env-file` hoặc secret của nền tảng.

## CI (GitHub Actions)

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) chạy cho mỗi PR và khi push lên `main` /
`Nhánh-của-đại-ca`:

- **Backend:** cài `requirements.txt` trên Python 3.11, `compileall`, `pytest tests/` (khi có test), khởi động
  uvicorn rồi kiểm tra `/health` có `models_loaded=true` và `POST /predict` trả 200.
- **Frontend:** `node --check frontend/js/*.js`, phục vụ `frontend/` và kiểm tra trang chính, `api.js`, mọi file
  JS/CSS mà HTML tham chiếu đều tồn tại.
- **Docker:** build image, chạy container, chờ `/health` báo model đã nạp.

Job nào lỗi thì PR hiện đỏ. Nên bật *Branch protection → Require status checks* cho `main`.

## Giảm cold start của Render

Render gói miễn phí cho server ngủ sau ~15 phút không có request; lần gọi đầu sau đó mất 30–90 giây.
[`.github/workflows/keep-render-warm.yml`](.github/workflows/keep-render-warm.yml) ping `/health` mỗi 10 phút và
ghi thời gian phản hồi vào trang tóm tắt của mỗi lần chạy.

- Workflow theo lịch **chỉ chạy trên nhánh mặc định (`main`)** – cần merge vào `main` mới có hiệu lực.
- URL mặc định là backend ở trên; đổi bằng biến repo `RENDER_HEALTH_URL` (Settings → Secrets and variables →
  Actions → Variables).
- GitHub có thể trễ lịch vài phút. Nếu vẫn gặp cold start, thêm một dịch vụ ping ngoài (UptimeRobot,
  cron-job.org, 5 phút/lần vào `/health`) hoặc nâng gói Render trả phí (không ngủ).

## Tên miền & HTTPS

- Vercel tự cấp chứng chỉ TLS và chuyển `http://` → `https://` (308, có HSTS).
- Gắn tên miền riêng: Vercel → Project → Settings → Domains → thêm domain; tại nhà cung cấp DNS tạo `CNAME`
  `www` → `cname.vercel-dns.com` (domain gốc dùng bản ghi `A` theo hướng dẫn của Vercel). Sau khi domain chạy,
  cập nhật bảng *Địa chỉ chính thức* ở trên.
- Gỡ bản cũ: trong project `kiemtratenmien` trên Vercel, xoá project hoặc thêm redirect sang domain chính.

## Nguồn dữ liệu

PhishVN – Mendeley Data v4 (CC BY 4.0) · PhiUSIIL – UCI #967 (CC BY 4.0).
