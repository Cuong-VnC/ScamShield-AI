/* Only copy an extension-created draft into the trusted website's form.
   The user must confirm, complete Turnstile and submit on the website. */
(async function () {
    const expected = new URL("bao-cao.html", SCAMSHIELD_CONFIG.SITE_URL);
    if (window.top !== window || location.origin !== expected.origin || location.pathname !== expected.pathname) return;
    try {
        const response = await chrome.runtime.sendMessage({ type: "scamshield-get-report-draft" });
        if (!response || !response.draft) return;
        const draft = response.draft;
        const urlField = document.getElementById("rfUrl");
        const reasonField = document.getElementById("rfDesc");
        if (!urlField || !reasonField) return;
        // Preserve any text already entered by the user or restored by the browser.
        for (const [field, value] of [[urlField, draft.url], [reasonField, draft.reason]]) {
            if (!field.value.trim()) {
                field.value = value;
                field.dispatchEvent(new Event("input", { bubbles: true }));
                field.dispatchEvent(new Event("change", { bubbles: true }));
            }
        }
        await chrome.runtime.sendMessage({ type: "scamshield-consume-report-draft" });
    } catch (_) { /* The normal website form remains usable. */ }
})();
