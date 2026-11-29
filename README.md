# ScamShield-AI

Web kiểm tra đường link lừa đảo (phishing) bằng model AI v8 (CNN+BiLSTM xếp chồng XGBoost), kèm giải thích dấu
hiệu đáng ngờ và thông tin tên miền (DNS, WHOIS, TLS, HTTP). Giao diện song ngữ Việt / Anh.

> Dự án học tập (nhóm ICTLab, USTH). Kết quả chỉ mang tính tham khảo: luôn cẩn trọng trước khi nhập mật khẩu,
> mã OTP hay chuyển tiền trên bất kỳ trang web nào.

| Thành phần | URL |
| --- | --- |
| Web (Vercel) | https://gaost25uytingiare.vercel.app/ |
| API (Render) | https://scamshield-ai-be.onrender.com ([`/health`](https://scamshield-ai-be.onrender.com/health)) |

`kiemtratenmien.vercel.app` là bản cũ, không còn dùng. Server miễn phí có thể mất khoảng 2 phút để khởi động lại
sau một thời gian không dùng.

## Cách quét một đường link

1. Bộ quy tắc chạy trên trình duyệt ([url-analyzer.js](frontend/js/url-analyzer.js)) tách cấu trúc URL và liệt kê
   dấu hiệu đáng ngờ.
2. Backend (`POST /predict`) lần lượt tra danh sách trong Supabase, kiểm tra DNS, URLhaus, Google Safe Browsing
   (Supabase, URLhaus và Safe Browsing chỉ chạy khi có key), whitelist rồi model AI.
3. Backend lỗi hoặc quá chậm thì web dùng kết quả bộ quy tắc và ghi chú rõ.

Trang báo cáo lưu báo cáo trên trình duyệt của người dùng và dẫn tới kênh cảnh báo chính thức.

## Cấu trúc

```
frontend/           web tĩnh: index.html, bao-cao.html, css/, js/
backend/src/        FastAPI: main.py, api_protection.py (CORS, rate limit), network_safety.py (chống SSRF),
                    domain_info.py, features.py, database.py, public_stats.py
backend/models/     7 file model v8
supabase/           SQL đề xuất
tests/              test_*.py (pytest), load_predict.py (đo tải)
scripts/            uptime_check.sh
docs/OPERATIONS.md  deploy, giám sát, log, branch protection, kết quả đo tải
.github/            CI, ping giữ server thức, giám sát
Dockerfile          image backend
```

## Chạy local

Cần Python 3.11 (xem `.python-version`).

```bash
python -m venv .venv && . .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env                                # điền key nếu có, không bắt buộc
uvicorn backend.src.main:app --reload --port 8000
```

Mở cửa sổ khác:

```bash
python -m http.server 5500 --directory frontend     # mở http://localhost:5500
```

Mở từ `localhost`, web tự gọi `http://localhost:8000`; trên domain thật gọi Render (`DEFAULT_API` trong
[api.js](frontend/js/api.js)). Ghi đè tạm bằng `?api=https://...`, xoá bằng `?api=reset`. Không mở file HTML trực
tiếp bằng `file://` vì API chặn origin đó.

## API

| Endpoint | Mô tả |
| --- | --- |
| `GET /health` | Trạng thái tiến trình, `models_loaded`, ngưỡng model. |
| `POST /predict` | Body `{"url": "..."}`; trả `status`, `probability`, `risk_level`, `domain_info`, `source`. |
| `GET /domain-info?url=` | Thông tin DNS / WHOIS / TLS / HTTP. |
| `GET /stats` | Số URL đang lưu (cần SQL ở `supabase/proposals/`). |
| `GET /docs` | Tài liệu tương tác của FastAPI. |

Lỗi trả JSON gồm `detail`, `error_code`, `request_id`. Mã thường gặp: `INVALID_URL`, `URL_BLOCKED`,
`RATE_LIMITED` (429), `SERVER_BUSY` (503, quá 4 lượt phân tích cùng lúc), `MODEL_NOT_READY`.

## Biến môi trường

| Biến | Mô tả |
| --- | --- |
| `PORT` | Cổng backend (mặc định 8000; Render tự đặt). |
| `ALLOWED_ORIGINS` | Domain web được gọi API, cách nhau bởi dấu phẩy. Trống = web chính thức. Localhost luôn được phép. |
| `SUPABASE_URL`, `SUPABASE_KEY` | Tuỳ chọn: danh sách đen/trắng và thống kê. Dùng key publishable/anon. |
| `URLHAUS_API_KEY` | Tuỳ chọn. |
| `GOOGLE_SAFE_BROWSING_API_KEY` | Tuỳ chọn. |
| `SCAMSHIELD_STATS_V1_CONFIRMED` | `true` để `/stats` dùng hàm SQL v1 đã được rà soát. |
| `FORWARDED_ALLOW_IPS` | Chỉ cho môi trường ngoài Render: proxy được tin. |

Không commit file `.env`.

## Docker

```bash
docker build -t scamshield-api .
docker run --rm -p 8000:8000 --env-file .env scamshield-api
curl http://localhost:8000/health
```

Image chỉ chứa `backend/` và `requirements.txt`, chạy bằng user không phải root, có `HEALTHCHECK`.

## Test và CI

```bash
pip install pytest
python -m pytest tests/ -q
```

[CI](.github/workflows/ci.yml) chạy cho mỗi PR và khi push lên `main` / `Nhánh-của-đại-ca`:

- **Backend:** cài thư viện, `compileall`, `pytest`, khởi động API và gọi `/health`, `/predict`.
- **Frontend:** `node --check`, kiểm tra các file HTML tham chiếu đều tồn tại.
- **Docker:** build image, chạy container, chờ model nạp xong.

## Deploy

Backend trên Render, web trên Vercel (Root Directory `frontend`). Các bước, cách kiểm tra và quay lại bản cũ:
[docs/OPERATIONS.md](docs/OPERATIONS.md).

## Model và dữ liệu

Notebook train và dataset không nằm trong nhánh này; xem thư mục `Train model/` trên nhánh `main`.
Nguồn dữ liệu: PhishVN – Mendeley Data v4 (CC BY 4.0) · PhiUSIIL – UCI #967 (CC BY 4.0).
