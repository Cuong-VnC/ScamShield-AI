/* Temporary report hand-off. Free-text reasons never appear in a URL. */
const REPORT_DRAFT_TTL_MS = 5 * 60 * 1000;
const reportDraftKey = (tabId) => `report-draft:${tabId}`;

function isReportPage(rawUrl) {
    try {
        const expected = new URL("bao-cao.html", SCAMSHIELD_CONFIG.SITE_URL);
        const actual = new URL(rawUrl);
        return actual.origin === expected.origin && actual.pathname === expected.pathname;
    } catch (_) { return false; }
}

async function handleReportDraftMessage(msg, sender) {
    if (sender.id !== chrome.runtime.id) throw new Error("Không có quyền mở bản nháp.");
    if (msg.type === "scamshield-open-report-form") {
        if (sender.url !== chrome.runtime.getURL("popup.html") || sender.tab) {
            throw new Error("Chỉ mở báo cáo từ popup của tiện ích.");
        }
        const url = sanitizeUrlForCheck(msg.url);
        const reason = typeof msg.reason === "string" ? msg.reason.trim() : "";
        if (!url || !reason || reason.length > 500) throw new Error("URL hoặc lý do báo cáo không hợp lệ.");
        const target = new URL("bao-cao.html", SCAMSHIELD_CONFIG.SITE_URL);
        target.searchParams.set("kind", "url");
        target.searchParams.set("subject", url);
        // Save before navigation so the content script cannot outrun storage.
        const tab = await chrome.tabs.create({ url: "about:blank", active: true });
        try {
            await chrome.storage.session.set({
                [reportDraftKey(tab.id)]: { url, reason, expiresAt: Date.now() + REPORT_DRAFT_TTL_MS },
            });
            await chrome.tabs.update(tab.id, { url: target.href });
        } catch (err) {
            await chrome.storage.session.remove(reportDraftKey(tab.id));
            await chrome.tabs.remove(tab.id).catch(() => {});
            throw err;
        }
        return { ok: true };
    }
    if (!sender.tab || sender.frameId !== 0 || !isReportPage(sender.url)) {
        throw new Error("Bản nháp chỉ dành cho trang báo cáo.");
    }
    const key = reportDraftKey(sender.tab.id);
    const stored = await chrome.storage.session.get(key);
    const draft = stored[key];
    if (!draft || draft.expiresAt <= Date.now()) {
        await chrome.storage.session.remove(key);
        return { draft: null };
    }
    if (msg.type === "scamshield-consume-report-draft") {
        await chrome.storage.session.remove(key);
        return { ok: true };
    }
    return { draft: { url: draft.url, reason: draft.reason } };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !["scamshield-open-report-form", "scamshield-get-report-draft", "scamshield-consume-report-draft"].includes(msg.type)) return;
    handleReportDraftMessage(msg, sender).then(sendResponse).catch(() => {
        sendResponse({ ok: false, error: "Không mở được bản nháp báo cáo. Vui lòng thử lại." });
    });
    return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
    chrome.storage.session.remove(reportDraftKey(tabId)).catch(() => {});
});
