// Trang chủ: quét URL, số liệu Supabase và lịch sử trên trình duyệt.

(() => {
  let scanSeq = 0;      // bỏ qua kết quả AI về muộn của lần quét trước
  let lastScan = null;  // { value, r } – để vẽ lại khi đổi ngôn ngữ mà không gọi lại model
  let busy = false;
  let verifying = false;
  let verifiedScan = null;
  let reloadTurnstile = false;

  const input = $("#checkInput");
  const form = $("#checkForm");
  const btn = $("#scanBtn");
  const box = $("#checkResult");
  const zone = $("#scanZone");
  const historyWrap = $("#scanHistory");
  const fieldError = $("#checkError");
  const captchaPanel = $("#scanCaptchaPanel");
  const captchaWidget = $("#scanCaptchaWidget");
  const captchaStatus = $("#scanCaptchaError");
  let captchaStatusKey = '';
  function showCaptchaStatus(key = '', ready = false) {
    captchaStatusKey = key;
    captchaStatus.hidden = !key;
    captchaStatus.textContent = key ? Language.t(key) : '';
    captchaStatus.classList.toggle('is-ready', ready);
  }
  input.addEventListener("input", () => { verifiedScan = null; showCaptchaStatus(); });
  captchaWidget.addEventListener("turnstile-status", event => {
    if (event.detail?.status !== 'success') {
      if (verifiedScan) showCaptchaStatus('scanCaptchaRetry');
      verifiedScan = null;
    }
  });

  function requestScanVerification() {
    return new Promise(resolve => {
      let settled = false;
      let timeout;
      function finish(token, failed = false) {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        captchaWidget.removeEventListener("turnstile-status", onStatus);
        input.removeEventListener("input", onCancel);
        captchaPanel.hidden = true;
        if (!token) window.resetTurnstileWidgets?.();
        if (failed) {
          reloadTurnstile = !window.turnstile;
          showCaptchaStatus('scanCaptchaRetry');
        }
        resolve(token);
      }
      function onCancel() { finish(null); }
      function onStatus(event) {
        if (event.detail?.status === 'success' && event.detail.token) finish(event.detail.token);
        else finish(null, true);
      }
      showCaptchaStatus();
      captchaWidget.addEventListener("turnstile-status", onStatus);
      input.addEventListener("input", onCancel);
      try {
        captchaPanel.hidden = false;
        captchaPanel.scrollIntoView({block: "nearest"});
        timeout = setTimeout(() => {
          if (!settled && !captchaWidget.dataset.turnstileRendered) finish(null, true);
        }, 20000);
        window.resetTurnstileWidgets?.();
        window.renderTurnstileWidgets?.({reloadScript: reloadTurnstile});
        reloadTurnstile = false;
      } catch { finish(null, true); }
    });
  }

  function setBusy(on) {
    busy = on;
    btn.disabled = on;
    btn.classList.toggle("is-busy", on);
    form.setAttribute("aria-busy", String(on));
    $("#scanBtnLabel").textContent = Language.t(on ? "scanBusy" : "scanBtn");
  }

  function showFieldError(on) {
    fieldError.hidden = !on;
    input.setAttribute("aria-invalid", String(on));
    $("span:last-child", fieldError).textContent = on ? Language.t("emptyInput") : "";
  }

  const updateZone = () => { zone.hidden = box.hidden && historyWrap.hidden; };

  // Đưa khối kết quả vào tầm nhìn (chỉ khi nó đang nằm ngoài màn hình).
  function scrollToResult() {
    const top = box.getBoundingClientRect().top;
    if (top < 60 || top > window.innerHeight * 0.55)
      box.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
  }

  async function runCheck(override) {
    if (busy || verifying) return;
    if (override !== undefined) input.value = override;
    const val = input.value;
    if (!val.trim()) { showFieldError(true); input.focus(); return; }
    showFieldError(false);

    // Verification prepares one scan; only a subsequent user action starts it.
    if (!verifiedScan || verifiedScan.url !== val || verifiedScan.expiresAt <= Date.now()) {
      verifiedScan = null;
      verifying = true;
      let token;
      try { token = await requestScanVerification(); }
      finally { verifying = false; }
      if (token && input.value === val) {
        verifiedScan = {url: val, token, expiresAt: Date.now() + 240000};
        showCaptchaStatus('scanCaptchaReady', true);
        btn.focus({preventScroll:true});
      }
      return;
    }
    const captchaToken = verifiedScan.token;
    verifiedScan = null;
    showCaptchaStatus();

    const seq = ++scanSeq;
    let scrolled = false;
    const show = (r) => {
      lastScan = { value: val, r };
      renderScanResult(box, r, val);
      updateZone();
      if (!scrolled) { scrolled = true; scrollToResult(); }
    };

    setBusy(true);
    try {
      const r = await analyzeUrlWithAi(val, (partial) => {
        if (seq !== scanSeq) return;
        show(partial);
        announce(Language.t("announcePending"));
      }, captchaToken);
      if (seq !== scanSeq) return;
      show(r);
      announce(Language.t("announceDone", { verdict: resultTitle(r) }));
      if (r.parsed?.requestUrl) saveHistory(val.trim(), r);
    } finally {
      if (seq === scanSeq) {window.resetTurnstileWidgets?.();setBusy(false);}
    }
  }

  // ---------- Lịch sử kiểm tra (chỉ lưu trên trình duyệt này) ----------
  const HISTORY_KEY = "scamshield_url_history";
  const MAX_HISTORY = 6;

  function readHistory() {
    const raw = store.get(HISTORY_KEY, []);
    return Array.isArray(raw) ? raw.filter((x) => x && typeof x.url === "string") : [];
  }

  function saveHistory(url, r) {
    const list = readHistory().filter((x) => x.url !== url);
    list.unshift({ url, status: r.ai?.status ?? null, source: r.ai?.source ?? null, time: Date.now() });
    store.set(HISTORY_KEY, list.slice(0, MAX_HISTORY));
    renderHistory();
  }

  function renderHistory() {
    const list = readHistory();
    historyWrap.hidden = !list.length;
    updateZone();
    if (!list.length) { $("#historyList").innerHTML = ""; return; }
    const label = { danger: "levelDanger", safe: "levelSafe", unknown: "levelUnknown" };
    $("#historyList").innerHTML = list.map((x, i) => {
      const d = new Date(x.time);
      const valid = !isNaN(d);
      const time = valid ? d.toLocaleString(Language.locale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
      const prediction = AiApi.verdictLevel(x);
      const level = prediction || "unknown";
      const verdict = x.status === "DomainNotFound" && prediction ? "titleNotFound" : label[level];
      const parsed = UrlAnalyzer.parse(x.url);
      const shownUrl = parsed?.hasUserInfo ? parsed.host : x.url;
      return `
      <li class="h-item">
        <span class="h-dot ${level}" aria-hidden="true"></span>
        <span class="h-main">
          <span class="h-url mono" title="${esc(shownUrl)}">${esc(shownUrl)}</span>
          <span class="h-meta">
            <b class="h-verdict ${level}">${esc(Language.t(verdict))}</b>
            ${valid ? `<time datetime="${d.toISOString()}">${esc(time)}</time>` : ""}
          </span>
        </span>
        <button type="button" class="btn btn-ghost btn-xs h-rescan" data-i="${i}" aria-label="${esc(Language.t("historyRescanAria", { url: shownUrl }))}">
          ${ico("refresh")}<span>${esc(Language.t("historyRescan"))}</span>
        </button>
      </li>`;
    }).join("");
    $$(".h-rescan", historyWrap).forEach((b) => b.addEventListener("click", () => runCheck(list[+b.dataset.i].url)));
  }

  $("#clearHistory").addEventListener("click", () => {
    store.set(HISTORY_KEY, []);
    renderHistory();
    announce(Language.t("announceCleared"));
    input.focus({ preventScroll: true });
  });

  // ---------- Sự kiện ----------
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!busy) runCheck();
  });
  input.addEventListener("input", () => { if (!fieldError.hidden && input.value.trim()) showFieldError(false); });

  // Nút "Thử lại với model AI" trong khối kết quả khi backend lỗi.
  box.addEventListener("click", (e) => {
    if (e.target.closest('[data-action="retry-ai"]') && lastScan && !busy) runCheck(lastScan.value);
  });
  box.addEventListener("click", async (event) => {
  const button = event.target.closest('[data-action="load-domain"]');
  if (!button || busy || !lastScan || lastScan.r.domainLoading) return;

  const scan = lastScan;
  const url = scan.r.parsed?.requestUrl;
  if (!url) return;

  scan.r.domainLoading = true;
  scan.r.domainFailed = false;
  renderScanResult(box, scan.r, scan.value);

  try {
    const data = await AiApi.domainInfo(url);
    if (!data?.domain_info?.host) throw new Error("Missing domain info");
    scan.r.ai.domain_info = data.domain_info;
  } catch {
    scan.r.domainFailed = true;
  } finally {
    scan.r.domainLoading = false;
    if (lastScan === scan) {
      renderScanResult(box, scan.r, scan.value);
      const summary = box.querySelector("details.di > summary");
      if (summary) {
        summary.parentElement.open = true;
        summary.focus();
      } else {
        box.querySelector('[data-action="load-domain"]')?.focus();
      }
    }
  }
});
  // Nút CTA "Quét một đường link ngay": cuộn lên ô quét và đặt con trỏ vào đó.
  $$("[data-focus-scan]").forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault();
    $("#kiem-tra").scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth" });
    setTimeout(() => input.focus({ preventScroll: true }), prefersReducedMotion() ? 0 : 500);
  }));

  const statFields = $$("[data-stat]");
  const statsStatus = $("#stats-status");
  const STATS_REFRESH_MS = 30000;
  const STATS_MAX_RETRY_MS = 120000;
  let statsData = null;
  let statsLoading = true;
  let statsTimer;
  let statsInFlight = false;
  let statsVisibility = 0;
  let statsStartedAt = -Infinity;
  let statsRetryDelay = 0;
  let statsRetryAt = 0;

  function renderStats() {
    const locale = Language.locale();
    const count = new Intl.NumberFormat(locale);
    const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 });
    let present = 0;
    for (const field of statFields) {
      const value = statsData?.[field.dataset.stat];
      const isRatio = field.dataset.stat === "malicious_ratio_percent";
      const valid = isRatio ? Number.isFinite(value) && value >= 0 && value <= 100
                            : Number.isSafeInteger(value) && value >= 0;
      if (!valid) {
        field.textContent = "—";
        continue;
      }
      present++;
      if (isRatio && value > 0 && value < 0.01) {
        field.textContent = "<" + percent.format(0.0001);
      } else {
        field.textContent = isRatio ? percent.format(value / 100) : count.format(value);
      }
    }
    statsStatus.textContent = statsLoading ? Language.t("statsLoading")
      : present === statFields.length ? ""
      : Language.t(present ? "statsPartial" : "statsUnavailable");
  }

  function validStats(data) {
    if (!data) return false;
    const { phishing_urls, legitimate_urls, total_urls, malicious_ratio_percent, status } = data;
    if (![phishing_urls, legitimate_urls, total_urls].every(value => Number.isSafeInteger(value) && value >= 0)
        || phishing_urls + legitimate_urls !== total_urls) return false;
    if (total_urls === 0) return status === "partial" && malicious_ratio_percent === null;
    return status === "available" && Number.isFinite(malicious_ratio_percent)
      && malicious_ratio_percent >= 0 && malicious_ratio_percent <= 100;
  }

  async function loadStats() {
    clearTimeout(statsTimer);
    if (document.hidden || statsInFlight) return;

    const now = performance.now();
    if (now < statsRetryAt) {
      statsTimer = setTimeout(loadStats, statsRetryAt - now);
      return;
    }
    statsStartedAt = now;
    statsInFlight = true;
    const visibility = statsVisibility;
    const data = await AiApi.stats().catch(() => null);
    statsInFlight = false;

    // Drop a response from before the tab was hidden. Reuse the same request
    // slot when the tab returns, even if the earlier request is still settling.
    if (document.hidden) return;
    if (visibility !== statsVisibility) {
      loadStats();
      return;
    }

    statsData = validStats(data) ? data : null;
    statsLoading = false;
    renderStats();
    statsRetryDelay = statsData ? 0 : Math.min(STATS_MAX_RETRY_MS, 2 * statsRetryDelay || STATS_REFRESH_MS);
    statsRetryAt = statsRetryDelay ? performance.now() + statsRetryDelay : 0;
    statsTimer = setTimeout(loadStats, statsRetryDelay || STATS_REFRESH_MS);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      statsVisibility++;
      clearTimeout(statsTimer);
    } else {
      loadStats();
    }
  });
  window.addEventListener("focus", () => {
    if (performance.now() - statsStartedAt >= 1000) loadStats();
  });

  // Đổi ngôn ngữ: vẽ lại kết quả, số liệu, lịch sử và nhãn nút.
  Language.onChange(() => {
    if (captchaStatusKey) showCaptchaStatus(captchaStatusKey, captchaStatusKey === 'scanCaptchaReady');
    if (lastScan) renderScanResult(box, lastScan.r, lastScan.value);
    renderHistory();
    $("#scanBtnLabel").textContent = Language.t(busy ? "scanBusy" : "scanBtn");
    if (!fieldError.hidden) showFieldError(true);
    renderStats();
  });

  // ---------- Khởi tạo ----------
  setBusy(false);
  renderHistory();
  renderStats();
  loadStats();

  // Mở từ trang báo cáo: index.html?scan=<url> → chỉ điền sẵn vào ô nhập và
  // focus, KHÔNG tự quét: người dùng tự xem lại đường link rồi bấm Quét
  // (tránh link do người khác gửi tự kích hoạt quét — finding S-1).
  // Tham số vẫn được bỏ khỏi thanh địa chỉ.
  const params = new URLSearchParams(location.search);
  const pre = params.get("scan");
  if (pre) {
    params.delete("scan");
    const qs = params.toString();
    history.replaceState(null, "", location.pathname + (qs ? `?${qs}` : "") + location.hash);
    input.value = pre;
    input.focus();
  }
})();
