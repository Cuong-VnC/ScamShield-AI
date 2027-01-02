// ScamShield-AI — cấu hình dùng chung cho background, popup và content script.
//
// SITE_URL: địa chỉ website chính thức của ScamShield-AI
// (scamshield-ai.cuongvnc.cv). Cả extension (popup, banner, nút
// "Xem đầy đủ" ↗) đều điều hướng về địa chỉ này.
//
// API_BASE: backend mới theo cấu trúc API ScamShield-AI
// (POST /predict, GET /domain-info, GET /stats, GET /health).
// Đã kiểm chứng live ngày 09/12/2026: /health trả models_loaded=true,
// /openapi.json có /predict + /domain-info + /stats + /health.
const SCAMSHIELD_CONFIG = {
    API_BASE: "https://scamshield-ai-be.onrender.com",
    SITE_URL: "https://scamshield-ai.cuongvnc.cv",
};
