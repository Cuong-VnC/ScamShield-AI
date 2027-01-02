// ScamShield-AI — cấu hình dùng chung cho background, popup và content script.
// API_BASE: backend mới theo cấu trúc API ScamShield-AI
// (POST /predict, POST /api/reports, GET /domain-info, GET /stats, GET /health).
// Đã kiểm chứng live ngày 09/12/2026: /health trả models_loaded=true,
// /openapi.json có /predict + /domain-info + /stats + /health.
// LƯU Ý: POST /api/reports và các endpoint /api/admin/* có trong cấu trúc
// API nhưng CHƯA có trên backend đang chạy — popup báo rõ khi gọi báo cáo
// mà máy chủ trả 404.
const SCAMSHIELD_CONFIG = {
    API_BASE: "https://scamshield-ai-a1xa.onrender.com",
    EXTENSION_SCAN_PATH: "/api/extension/predict",
    SITE_URL: "https://scamshield-ai.cuongvnc.cv/",
};
