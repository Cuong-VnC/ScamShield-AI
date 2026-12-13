/**
 * ScamShield-AI — cắt URL trước khi kiểm tra / lưu trữ (S-5, quyền riêng tư).
 *
 * File thuần, KHÔNG dùng chrome API, để dùng chung được ở mọi nơi:
 *   - background service worker: importScripts("url-sanitize.js")
 *   - popup / content script: thẻ <script> / khai báo trong manifest
 *   - Node test (tests/sanitize.test.mjs): module.exports ở cuối file
 *     (có guard typeof module nên trình duyệt bỏ qua; đây là cách ít phá
 *     vỡ nhất — không phải đổi service worker sang type:"module").
 *
 * Nguyên tắc: URL đầy đủ (kèm query string / fragment) KHÔNG BAO GIỜ rời
 * khỏi máy người dùng và không được lưu ở bất cứ đâu (cache, tab state,
 * khóa báo cáo, sessionStorage, thông báo). Query/fragment là nơi hay chứa
 * token đặt lại mật khẩu, mã xác minh, link mời riêng tư — mô hình kiểm tra
 * chỉ cần scheme + host + path.
 */
(function (global) {
    "use strict";

    /**
     * Chỉ giữ scheme + host + path; cắt bỏ hoàn toàn query string và
     * fragment (kể cả userinfo dạng https://user:pass@host/ nếu có).
     * Trả null nếu URL không hợp lệ hoặc scheme không phải http/https.
     */
    function sanitizeUrlForCheck(rawUrl) {
        if (typeof rawUrl !== "string" || !rawUrl) return null;
        let u;
        try { u = new URL(rawUrl); } catch (e) { return null; }
        if (u.protocol !== "http:" && u.protocol !== "https:") return null;
        if (!u.hostname) return null;
        // u.host gồm hostname + port (nếu có), không gồm userinfo.
        // u.pathname giữ nguyên đường dẫn (đã mã hóa phần trăm như URL gốc).
        return u.protocol + "//" + u.host + u.pathname;
    }

    /**
     * Các đoạn path nhạy cảm: trang đăng nhập / xác thực / đặt lại mật khẩu.
     * Query đã bị cắt nên đây là lớp phòng thủ THÊM: kiểm tra TỰ ĐỘNG bỏ qua
     * hẳn các trang này (không gửi cả host + path lên server), vì chỉ riêng
     * việc biết người dùng đang ở trang reset-password của dịch vụ nào cũng
     * là thông tin không cần thiết phải rời khỏi máy.
     * So khớp chuỗi con trên path, không phân biệt hoa thường.
     */
    const SENSITIVE_PATH_SEGMENTS = [
        "/reset-password",
        "/password-reset",
        "/auth/",
        "/login",
        "/oauth",
        "/verify",
        "/confirm",
        "/magic-link",
    ];

    /** true nếu path của URL thuộc nhóm nhạy cảm ở trên. URL lỗi -> true (bỏ qua cho chắc). */
    function isSensitiveUrl(rawUrl) {
        let u;
        try { u = new URL(rawUrl); } catch (e) { return true; }
        let path = u.pathname || "/";
        try { path = decodeURIComponent(path); } catch (e) { /* giữ nguyên bản mã hóa */ }
        path = path.toLowerCase();
        return SENSITIVE_PATH_SEGMENTS.some((seg) => path.includes(seg));
    }

    const api = { sanitizeUrlForCheck, isSensitiveUrl, SENSITIVE_PATH_SEGMENTS };
    global.sanitizeUrlForCheck = sanitizeUrlForCheck;
    global.isSensitiveUrl = isSensitiveUrl;
    global.ScamShieldUrlSanitize = api;
    if (typeof module !== "undefined" && module.exports) {
        module.exports = api;
    }
})(typeof globalThis !== "undefined" ? globalThis : this);
