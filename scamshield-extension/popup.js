/**
 * ScamShield-AI — popup.
 * Popup KHÔNG tự gọi API kiểm tra: nó chỉ hiển thị kết quả mà background
 * service worker đã kiểm tra sẵn cho tab hiện tại (kiểm tra chủ động).
 * Nút "Kiểm tra lại" yêu cầu background kiểm tra lại, bỏ qua cache.
 *
 * Ngoại lệ duy nhất: nút "Gửi báo cáo" gọi TRỰC TIẾP POST /api/reports
 * (Client, không cần đăng nhập) để báo cáo URL này tới Admin. Theo cấu
 * trúc API, Client chỉ gửi { url, reason } — không gửi status, decision
 * hay quyền quản trị. Trạng thái ban đầu của báo cáo là pending.
 *
 * Quyền riêng tư (S-5): mọi URL popup dùng — gửi báo cáo, khóa chống gửi
 * trùng trong storage, link "Xem đầy đủ" (?scan=), message nhờ background
 * kiểm tra — đều là bản ĐÃ CẮT query/fragment (sanitizeUrlForCheck trong
 * url-sanitize.js, nạp trước popup.js ở popup.html). Popup không hiển thị
 * URL đầy đủ và không gửi cookie/nội dung trang đi đâu; fetch duy nhất là
 * POST /api/reports tới API_BASE trong config.js.
 */

const API_BASE = SCAMSHIELD_CONFIG.API_BASE;
const SITE_URL = SCAMSHIELD_CONFIG.SITE_URL;

// Giới hạn tần suất gửi báo cáo (theo cấu trúc API): mỗi URL chỉ báo cáo
// lại sau 24 giờ. Lưu dấu trên máy người dùng (chrome.storage.local).
const REPORT_TIMEOUT_MS = 30000;
const REPORT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

// Khóa chống gửi trùng luôn dựng từ URL đã cắt query/fragment.
function reportKey(url) { return "reported:" + (sanitizeUrlForCheck(url) || ""); }

// URL của tab hiện tại, đã cắt query/fragment (null nếu không phải http/https).
function sanitizedTabUrl() {
    return sanitizeUrlForCheck(currentTab && currentTab.url);
}

async function getReportedAt(url) {
    try {
        const got = await chrome.storage.local.get(reportKey(url));
        const t = got[reportKey(url)];
        return typeof t === "number" ? t : 0;
    } catch (e) { return 0; }
}

async function setReportedAt(url) {
    try { await chrome.storage.local.set({ [reportKey(url)]: Date.now() }); } catch (e) { /* ignore */ }
}

function showReportStatus(text, isError) {
    const el = $("reportStatus");
    el.hidden = false;
    el.textContent = text;
    el.style.color = isError ? "var(--danger)" : "var(--primary)";
}

async function sendReport(rawUrl, reason) {
    // Cắt query/fragment ngay tại điểm gửi, không tin nơi gọi đã cắt.
    const url = sanitizeUrlForCheck(rawUrl);
    if (!url) throw new Error("Trang này không có URL http(s) để báo cáo.");
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REPORT_TIMEOUT_MS);
    try {
        const res = await fetch(`${API_BASE}/api/reports`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url, reason }),
            signal: controller.signal,
        });
        clearTimeout(timeoutId);
        let data = null;
        try { data = await res.json(); } catch (e) { /* ignore */ }
        if (res.status === 404) {
            throw new Error("Máy chủ chưa hỗ trợ báo cáo (API /api/reports chưa được triển khai trên backend hiện tại).");
        }
        if (res.status === 429) {
            throw new Error("Bạn gửi báo cáo quá nhanh, thử lại sau ít phút.");
        }
        if (!res.ok) {
            throw new Error((data && data.detail) || `Máy chủ trả về lỗi HTTP ${res.status}`);
        }
        return data;
    } catch (err) {
        clearTimeout(timeoutId);
        throw err;
    }
}

const $ = (id) => document.getElementById(id);

const SOURCE_LABELS = {
    whitelist: "Danh sách tin cậy",
    ai_analysis: "Mô hình AI",
    database_blacklist: "Cơ sở dữ liệu đen",
    database_whitelist: "Cơ sở dữ liệu trắng",
    urlhaus_database: "URLhaus",
    google_safe_browsing: "Google Safe Browsing",
    domain_check: "Kiểm tra tên miền",
};

const VERDICT_TEXT = {
    safe: { pill: "AN TOÀN", desc: "Chưa thấy dấu hiệu lừa đảo. Tuy vậy, hãy luôn kiểm tra kỹ tên miền trước khi đăng nhập." },
    suspicious: { pill: "NGHI NGỜ — CẦN THẬN TRỌNG", desc: "Trang có một số dấu hiệu đáng ngờ. Không nên nhập thông tin nhạy cảm cho đến khi chắc chắn." },
    danger: { pill: "NGUY HIỂM: URL LỪA ĐẢO", desc: "Đừng nhập mật khẩu, mã OTP hay chuyển tiền trên trang này. Hãy đóng tab và báo cáo nếu cần." },
    dead: { pill: "TÊN MIỀN KHÔNG TỒN TẠI", desc: "Tên miền này không phân giải được trên Internet — có thể đã bị xóa hoặc chưa từng được đăng ký." },
};

const RISK_COLOR = {
    safe: "var(--success)",
    suspicious: "var(--warning)",
    danger: "var(--danger)",
    dead: "var(--grey)",
    unknown: "var(--grey)",
};

function showState(id) {
    ["stateChecking", "stateSkipped", "stateUnknown", "stateResult"].forEach((s) => {
        $(s).hidden = s !== id;
    });
}

function fmtAge(v) {
    if (v === null || v === undefined || v === "N/A") return null;
    const n = Number(v);
    if (Number.isFinite(n)) return n.toLocaleString("vi-VN") + " ngày";
    return String(v);
}

function reasonRows(st) {
    const rows = [];
    const tr = st.technical_report || {};
    const di = st.domain_info || {};
    if (st.source) rows.push(["Nguồn kết luận", SOURCE_LABELS[st.source] || st.source]);
    if (st.risk_level) rows.push(["Mức rủi ro", st.risk_level]);
    const age = fmtAge(tr.domain_age ?? (di.whois && di.whois.age_days));
    if (age) rows.push(["Tuổi tên miền", age]);
    if (tr.impersonation_risk) rows.push(["Nguy cơ giả mạo", tr.impersonation_risk]);
    if (tr.is_shortened === true) rows.push(["Link rút gọn", "Có"]);
    if (tr.nn_probability !== undefined && tr.nn_probability !== null) {
        rows.push(["Điểm mô hình NN", (Number(tr.nn_probability) * 100).toFixed(1) + "%"]);
    }
    if (di.tls && di.tls.checked) {
        rows.push(["Chứng chỉ TLS", di.tls.valid === true ? "Hợp lệ" : "Không hợp lệ"]);
    }
    if (di.status) {
        const map = { active: "Đang hoạt động", inactive: "Không hoạt động", nonexistent: "Không tồn tại" };
        rows.push(["Trạng thái tên miền", map[di.status] || di.status]);
    }
    if (st.warning) rows.push(["Cảnh báo", st.warning]);
    return rows;
}

function renderResult(st) {
    const pill = $("verdictPill");
    const txt = VERDICT_TEXT[st.cls] || { pill: "CHƯA RÕ", desc: "" };
    pill.textContent = txt.pill;
    pill.className = "verdict-pill " + st.cls;
    $("verdictDesc").textContent = st.message && st.cls === "dead" ? st.message : txt.desc;

    const pct = (st.probability !== null && st.probability !== undefined && Number.isFinite(Number(st.probability)))
        ? Math.max(0, Math.min(100, Number(st.probability) * 100)) : null;
    $("riskValue").textContent = pct === null ? "—" : pct.toFixed(0) + "%";
    const fill = $("riskFill");
    fill.style.width = pct === null ? "0%" : pct.toFixed(0) + "%";
    fill.style.background = RISK_COLOR[st.cls] || "var(--grey)";

    const ul = $("reasonsList");
    ul.innerHTML = "";
    reasonRows(st).forEach(([label, value]) => {
        const li = document.createElement("li");
        const k = document.createElement("span");
        k.className = "reason-key";
        k.textContent = label;
        const v = document.createElement("span");
        v.className = "reason-val";
        v.textContent = value;
        li.append(k, v);
        ul.appendChild(li);
    });

    $("checkedAt").textContent = st.time
        ? "Kiểm tra lúc " + new Date(st.time).toLocaleString("vi-VN")
        : "";
    showState("stateResult");
}

function renderState(st) {
    if (!st) { showState("stateChecking"); return; }
    if (st.state === "checking") { showState("stateChecking"); return; }
    if (st.state === "skipped") { showState("stateSkipped"); return; }
    if (st.state === "unknown") {
        if (st.error) $("unknownReason").textContent = st.error + " Đây KHÔNG phải kết luận an toàn.";
        showState("stateUnknown");
        return;
    }
    renderResult(st);
}

async function getTabState(tabId) {
    try {
        return await chrome.runtime.sendMessage({ type: "scamshield-get-tab", tabId });
    } catch (e) {
        return null;
    }
}

let currentTab = null;
let pollTimer = null;

async function refresh() {
    if (!currentTab) return;
    const res = await getTabState(currentTab.id);
    renderState(res && res.state);
    // Đang kiểm tra thì hỏi lại mỗi 2s cho tới khi có kết quả (tối đa ~95s).
    if (res && res.state && res.state.state === "checking") {
        clearTimeout(pollTimer);
        pollTimer = setTimeout(refresh, 2000);
    }
}

document.addEventListener("DOMContentLoaded", async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentTab = tab || null;
        if (sanitizedTabUrl()) {
        const detailUrl = new URL(SITE_URL);
        // Chỉ đưa URL đã cắt query/fragment sang website qua ?scan=.
        detailUrl.searchParams.set("scan", sanitizedTabUrl());
        $("detailsLink").href = detailUrl.href;
    } else {
        $("detailsLink").href = SITE_URL;
    }
    // Nếu background chưa có trạng thái cho tab này (vd. vừa cài extension),
    // yêu cầu kiểm tra ngay thay vì đứng im.
    const res = await getTabState(currentTab ? currentTab.id : -1);
    if (!res || !res.state) {
        if (sanitizedTabUrl()) {
            try {
                await chrome.runtime.sendMessage({ type: "scamshield-check-now", tabId: currentTab.id, url: sanitizedTabUrl() });
            } catch (e) { /* ignore */ }
        }
    }
    refresh();

    $("recheckBtn").addEventListener("click", async () => {
        if (!sanitizedTabUrl()) return;
        showState("stateChecking");
        try {
            await chrome.runtime.sendMessage({ type: "scamshield-recheck", tabId: currentTab.id, url: sanitizedTabUrl() });
        } catch (e) { /* ignore */ }
        refresh();
    });

    // ---- Báo cáo URL này tới Admin (POST /api/reports, không cần đăng nhập) ----
    // Ô báo cáo ẩn mặc định cho gọn; bấm nút cờ 🚩 để mở/đóng.
    const reportToggleBtn = $("reportToggleBtn");
    const reportBox = $("reportBox");
    reportToggleBtn.addEventListener("click", () => {
        reportBox.hidden = !reportBox.hidden;
        if (!reportBox.hidden) $("reportReason").focus();
    });
    const reportBtn = $("reportBtn");
    const reportReason = $("reportReason");
    let reporting = false;
    if (sanitizedTabUrl()) {
        const reportedAt = await getReportedAt(sanitizedTabUrl());
        if (reportedAt && Date.now() - reportedAt < REPORT_COOLDOWN_MS) {
            reportBtn.disabled = true;
            reportReason.disabled = true;
            reportToggleBtn.disabled = true;
            reportToggleBtn.title = "Bạn đã báo cáo URL này rồi (mỗi URL chỉ báo cáo lại sau 24 giờ).";
        }
    }
    reportBtn.addEventListener("click", async () => {
        if (!sanitizedTabUrl() || reporting) return;
        const reason = (reportReason.value || "").trim();
        if (!reason) {
            showReportStatus("Nhập lý do báo cáo trước khi gửi.", true);
            reportReason.focus();
            return;
        }
        reporting = true;
        reportBtn.disabled = true;
        reportBtn.textContent = "Đang gửi…";
        try {
            await sendReport(sanitizedTabUrl(), reason);
            await setReportedAt(sanitizedTabUrl());
            reportReason.disabled = true;
            showReportStatus("Đã gửi báo cáo. Trạng thái: chờ duyệt (pending) — Admin sẽ xem xét và đưa vào blacklist nếu đúng.", false);
        } catch (err) {
            reportBtn.disabled = false;
            const msg = err && err.name === "AbortError"
                ? "Quá 30 giây chưa gửi được báo cáo, thử lại sau."
                : (err && err.message) || "Không gửi được báo cáo.";
            showReportStatus(msg, true);
        } finally {
            reporting = false;
            reportBtn.textContent = "Gửi báo cáo";
        }
    });
});
