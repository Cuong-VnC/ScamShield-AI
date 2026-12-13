/**
 * ScamShield-AI — content script: banner cảnh báo trên trang.
 * Background gửi message "scamshield-show-banner" khi trang được đánh giá
 * Nguy hiểm / Nghi ngờ. Banner là thanh cố định ở đầu trang, có nút đóng;
 * đóng rồi thì không hiện lại cho URL đó trong phiên này.
 *
 * Quyền riêng tư (S-5): content script KHÔNG đọc/gửi document.cookie, nội
 * dung trang hay URL đầy đủ đi đâu — nó chỉ nhận message từ background và
 * hiện banner. URL trong message vốn đã được background cắt query/fragment;
 * ở đây cắt lại một lần nữa (url-sanitize.js nạp trước content.js trong
 * manifest) trước khi dùng làm khóa sessionStorage và link "Xem chi tiết",
 * phòng khi message đến từ bản background cũ. Content script không fetch.
 */
(function () {
    const BANNER_ID = "scamshield-banner";
    const STYLE_ID = "scamshield-banner-style";
    const DISMISSED_PREFIX = "scamshield-dismissed:";

    const COLORS = {
        danger: { bg: "#FBE4E8", border: "#C8102E", text: "#6E0A1E", pillBg: "#C8102E" },
        suspicious: { bg: "#FDF0DC", border: "#A35400", text: "#5C3A00", pillBg: "#A35400" },
    };

    function injectStyle() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.textContent = [
            "#" + BANNER_ID + " {",
            "  position: fixed; top: 0; left: 0; right: 0; z-index: 2147483647;",
            "  display: flex; align-items: center; gap: 10px;",
            "  padding: 10px 14px;",
            "  font-family: Inter, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif;",
            "  font-size: 14px; line-height: 1.45;",
            "  border-bottom: 3px solid;",
            "  box-shadow: 0 2px 12px rgba(28, 25, 23, .25);",
            "}",
            "#" + BANNER_ID + " .scamshield-icon { font-size: 18px; flex: none; }",
            "#" + BANNER_ID + " .scamshield-text { flex: 1; min-width: 0; }",
            "#" + BANNER_ID + " .scamshield-text strong { font-weight: 800; }",
            "#" + BANNER_ID + " .scamshield-link {",
            "  flex: none; font-weight: 700; color: #1E40AF; text-decoration: underline;",
            "}",
            "#" + BANNER_ID + " .scamshield-close {",
            "  flex: none; cursor: pointer; border: 1px solid #e5e0d5; background: #ffffff;",
            "  color: #17264F; border-radius: 8px; width: 28px; height: 28px;",
            "  font-size: 14px; line-height: 1; padding: 0;",
            "}",
        ].join("\n");
        (document.head || document.documentElement).appendChild(style);
    }

    function pushPageDown(height) {
        if (document.body) {
            document.body.style.setProperty("padding-top", height + "px", "important");
            document.body.setAttribute("data-scamshield-pushed", "1");
        }
    }

    function restorePage() {
        if (document.body && document.body.getAttribute("data-scamshield-pushed")) {
            document.body.style.removeProperty("padding-top");
            document.body.removeAttribute("data-scamshield-pushed");
        }
    }

    function showBanner(msg) {
        const safeUrl = sanitizeUrlForCheck(msg.url) || "";
        try {
            if (safeUrl && sessionStorage.getItem(DISMISSED_PREFIX + safeUrl)) return;
        } catch (e) { /* sessionStorage không dùng được thì vẫn hiện banner */ }
        if (!document.body) return;
        injectStyle();

        let banner = document.getElementById(BANNER_ID);
        const colors = COLORS[msg.cls] || COLORS.suspicious;
        const pct = (msg.probability !== null && msg.probability !== undefined
            && Number.isFinite(Number(msg.probability)))
            ? Math.round(Number(msg.probability) * 100) + "%" : "";
                const detailUrl = new URL(msg.siteUrl);
        if (safeUrl) detailUrl.searchParams.set("scan", safeUrl);
        if (!banner) {
            banner = document.createElement("div");
            banner.id = BANNER_ID;
            banner.setAttribute("role", "alert");
            banner.innerHTML =
                '<span class="scamshield-icon">⚠️</span>' +
                '<span class="scamshield-text"></span>' +
                '<a class="scamshield-link" target="_blank" rel="noopener">Xem chi tiết</a>' +
                '<button type="button" class="scamshield-close" title="Đóng cảnh báo" aria-label="Đóng cảnh báo">✕</button>';
            banner.querySelector(".scamshield-close").addEventListener("click", () => {
                try { if (safeUrl) sessionStorage.setItem(DISMISSED_PREFIX + safeUrl, "1"); } catch (e) { /* ignore */ }
                banner.remove();
                restorePage();
            });
            document.body.prepend(banner);
        }
        banner.style.background = colors.bg;
        banner.style.borderBottomColor = colors.border;
        banner.style.color = colors.text;
        const text = banner.querySelector(".scamshield-text");
        const strong = document.createElement("strong");
        strong.textContent = "ScamShield-AI: Trang này " + (msg.label || "đáng ngờ").toUpperCase();
        text.textContent = "";
        text.appendChild(strong);
        text.appendChild(document.createTextNode(
            (pct ? " — rủi ro " + pct + ". " : ". ") +
            "Đừng nhập mật khẩu, mã OTP hay chuyển tiền trên trang này."
        ));
        const link = banner.querySelector(".scamshield-link");
                link.href = detailUrl.href;
        pushPageDown(banner.offsetHeight || 48);
    }

    chrome.runtime.onMessage.addListener((msg) => {
        if (msg && msg.type === "scamshield-show-banner") {
            showBanner(msg);
        }
    });
})();
