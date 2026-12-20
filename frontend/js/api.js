// Kết nối tới backend model AI (FastAPI trong backend/src/main.py).
// API: POST /predict, GET /health, GET /stats. Không phụ thuộc DOM.
//
// Địa chỉ backend (cố định trong code, KHÔNG nhận từ URL/localStorage —
// cơ chế ?api= cũ cho phép link độc hại trỏ site thật sang máy chủ giả mạo,
// finding S-1 trong báo cáo kiểm thử 13/12/2026):
//   - trang mở từ localhost / 127.0.0.1 / file:// → http://localhost:8000
//   - còn lại → máy chủ Render (DEFAULT_API)

const AiApi = (() => {
  const DEFAULT_API = "https://scamshield-ai-a1xa.onrender.com";
  const LOCAL_API = "http://localhost:8000";
  // Dọn khóa ghi đè backend của cơ chế ?api= cũ: máy nào từng mở link độc hại
  // sẽ bị xóa địa chỉ máy chủ giả đã lưu, quay về backend thật ở trên.
  try { localStorage.removeItem("scamshield_api_base"); } catch {}
  // Máy chủ Render miễn phí có thể mất 30–60 giây để khởi động lại.
  const PREDICT_TIMEOUT = 90000;
  const HEALTH_TIMEOUT = 8000;
  const STATS_TIMEOUT = 15000;

  function resolveBase() {
    const h = location.hostname;
    if (location.protocol === "file:" || h === "localhost" || h === "127.0.0.1") return LOCAL_API;
    return DEFAULT_API;
  }
  const BASE = resolveBase();

  // [redesign] Lỗi mang thêm `code` (timeout | network | http | invalid | detail) để giao diện
  // dịch VI/EN; `message` tiếng Việt giữ nguyên như bản gốc để tương thích.
  function apiError(code, message, extra) {
    return Object.assign(new Error(message), { code }, extra);
  }

  async function fetchJson(path, opts, timeout) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(BASE + path, { ...opts, signal: ctrl.signal });
      let data = null;
      try { data = await res.json(); } catch (e) {
        if (e.name === "AbortError") throw e;
      }
      if (!res.ok) {
        const detail = data && data.detail;
        const fields = {
          status: res.status,
          detail,
          backendCode: data?.error_code,
          requestId: data?.request_id,
        };
        throw typeof detail === "string"
          ? apiError("detail", detail, fields)
          : apiError("http", `Máy chủ trả về lỗi HTTP ${res.status}`, fields);
      }
      if (!data) throw apiError("invalid", "Dữ liệu trả về không hợp lệ.");
      return data;
    } catch (e) {
      if (e.name === "AbortError") throw apiError("timeout", "Máy chủ phản hồi quá chậm (có thể đang khởi động lại).");
      if (e instanceof TypeError) throw apiError("network", "Không kết nối được máy chủ model AI.");
      throw e;
    } finally {
      clearTimeout(t);
    }
  }

  // Gọi một lần dùng chung cho cả trang; cũng giúp "đánh thức" máy chủ Render sớm.
  // [redesign] health({ force: true }) hỏi lại máy chủ (dùng khi Render đang khởi động lại).
  let healthPromise = null;
  function health(opts = {}) {
    if (opts.force) healthPromise = null;
    healthPromise ??= fetchJson("/health", {}, HEALTH_TIMEOUT).then(
      (d) => ({ ok: Boolean(d.models_loaded), data: d }),
      (e) => ({ ok: false, error: e.message, code: e.code })
    );
    return healthPromise;
  }

  const VERDICT_LEVELS = new Map([
    ["Safe", "safe"], ["Phishing", "danger"], ["Phishing/Malicious", "danger"],
    ["DomainNotFound", "unknown"],
  ]);
  function verdictLevel(data) {
    return typeof data?.source === "string" && data.source.trim()
      ? VERDICT_LEVELS.get(data.status) : undefined;
  }

  function predict(url, captchaToken) {
    return fetchJson("/predict", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: url.trim(), captcha_token: captchaToken || "" }),
    }, PREDICT_TIMEOUT).then((data) => {
      if (!verdictLevel(data)) throw apiError("invalid", "Dữ liệu dự đoán không hợp lệ.");
      return data;
    });
  }

  function stats() {
    return fetchJson("/stats", { cache: "no-store" }, STATS_TIMEOUT);
  }

  // images: mảng data URL ảnh minh chứng (tùy chọn, tối đa 3, đã nén ở report.js).
  function report(url, reason, captchaToken, images = []) {
    const body = { url, reason, captcha_token: captchaToken || "" };
    if (images.length) body.images = images;
    return fetchJson("/api/reports", {
      method: "POST", cache: "no-store", credentials: "omit", redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }, images.length ? 90000 : 25000).then(data => {
      if (typeof data.id !== "string" || data.status !== "pending" || typeof data.created_at !== "string")
        throw apiError("invalid", "Phản hồi gửi báo cáo không hợp lệ.");
      return data;
    });
  }
function domainInfo(url) {
  const query = new URLSearchParams({ url });
  return fetchJson(`/domain-info?${query}`, { cache: "no-store" }, 25000);
}
  return { BASE, health, predict, stats, report, verdictLevel, domainInfo };
})();
