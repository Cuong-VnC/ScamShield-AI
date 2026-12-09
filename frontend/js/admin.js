// Prototype moderation UI. Reviews are stored only in this browser.

(() => {
  const REPORTS_KEY = "scamshield_reports";
  const REVIEWS_KEY = "scamshield_admin_reviews";
  const SESSION_KEY = "scamshield_admin_demo_session";
  const DEMO_USERNAME = "admin";
  const DEMO_PASSWORD = "demo123";
  const DEMO_REPORTS = [
    {
      id: "demo-1",
      target: "https://example.com/verify-account",
      category: "Website giả mạo / đánh cắp đăng nhập",
      desc: "Mẫu: tin nhắn yêu cầu đăng nhập để xác minh tài khoản.",
      at: Date.now() - 2 * 60 * 60 * 1000,
      source: "demo",
      initialStatus: "pending",
    },
    {
      id: "demo-2",
      target: "https://example.org/nhan-qua",
      category: "Trúng thưởng, quà tặng",
      desc: "Mẫu: trang yêu cầu phí giao hàng để nhận quà.",
      at: Date.now() - 9 * 60 * 60 * 1000,
      source: "demo",
      initialStatus: "approved",
    },
    {
      id: "demo-3",
      target: "http://192.0.2.10/bank",
      category: "Giả mạo ngân hàng",
      desc: "Mẫu: URL dùng địa chỉ IP thay cho tên miền.",
      at: Date.now() - 26 * 60 * 60 * 1000,
      source: "demo",
      initialStatus: "rejected",
    },
  ];
  const errorEl = $("#adminError");
  const loginErrorEl = $("#adminLoginError");
  const loginForm = $("#adminLoginForm");
  const loginSection = $("#adminLogin");
  const dashboard = $("#adminDashboard");
  const listEl = $("#adminReports");
  const searchEl = $("#reportSearch");
  const filterEl = $("#statusFilter");
  let browserReports = [];
  let reviews = {};
  let storageReady = true;
  let loginErrorKey = null;

  function showLoginError(key) {
    loginErrorKey = key;
    loginErrorEl.textContent = key ? Language.t(key) : "";
    loginErrorEl.hidden = !key;
  }

  function showDashboard() {
    loginSection.hidden = true;
    dashboard.hidden = false;
    loadData();
    render();
    $("#adminLogout").focus();
  }

  function showLogin() {
    dashboard.hidden = true;
    loginSection.hidden = false;
    browserReports = [];
    reviews = {};
    listEl.replaceChildren();
    searchEl.value = "";
    filterEl.value = "all";
    loginForm.reset();
    showLoginError(null);
    $("#adminUsername").focus();
  }

  loginForm.addEventListener("submit", (event) => {
    event.preventDefault();
    showLoginError(null);
    const username = $("#adminUsername").value.trim();
    const password = $("#adminPassword").value;
    if (username !== DEMO_USERNAME || password !== DEMO_PASSWORD) {
      showLoginError("adminLoginInvalid");
      $("#adminPassword").setAttribute("aria-invalid", "true");
      return;
    }

    try {
      sessionStorage.setItem(SESSION_KEY, "authenticated");
    } catch (error) {
      showLoginError("adminSessionError");
      console.error("Could not start the demo admin session.", error);
      return;
    }
    $("#adminPassword").removeAttribute("aria-invalid");
    showDashboard();
  });

  $("#adminLogout").addEventListener("click", () => {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch (error) {
      showLoginError("adminSessionError");
      console.error("Could not end the demo admin session.", error);
      return;
    }
    showLogin();
  });

  function readJson(key, fallback) {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  }

  function loadData() {
    try {
      const savedReports = readJson(REPORTS_KEY, []);
      const savedReviews = readJson(REVIEWS_KEY, {});
      if (!Array.isArray(savedReports)) throw new Error("Invalid reports data");
      if (!savedReviews || typeof savedReviews !== "object" || Array.isArray(savedReviews))
        throw new Error("Invalid review data");
      browserReports = savedReports
        .filter((report) => report && typeof report.target === "string")
        .map((report, index) => ({
          id: `browser-${String(report.at ?? "no-date")}-${index}`,
          target: report.target,
          category: typeof report.category === "string" ? report.category : "",
          desc: typeof report.desc === "string" ? report.desc : "",
          at: report.at,
          source: "browser",
          initialStatus: "pending",
        }));
      reviews = savedReviews;
      storageReady = true;
      errorEl.hidden = true;
    } catch (error) {
      browserReports = [];
      reviews = {};
      storageReady = false;
      errorEl.textContent = Language.t("adminStorageError");
      errorEl.hidden = false;
      console.error("Could not read local report data.", error);
    }
  }

  function statusOf(report) {
    const value = reviews[report.id];
    return ["pending", "approved", "rejected"].includes(value) ? value : report.initialStatus;
  }

  function categoryLabel(value) {
    if (value === "Website giả mạo / đánh cắp đăng nhập") return Language.t("cat_phishing");
    if (value === "Khác") return Language.t("cat_other");
    return Language.scamType(value);
  }

  function formatDate(value) {
    const date = typeof value === "number" || typeof value === "string" ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime())
      ? new Intl.DateTimeFormat(Language.locale(), { dateStyle: "medium", timeStyle: "short" }).format(date)
      : Language.t("adminUnknownDate");
  }

  function makeButton(labelKey, status, report, disabled) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `btn btn-xs ${status === "approved" ? "btn-primary" : "btn-ghost"}`;
    button.textContent = Language.t(labelKey);
    button.disabled = disabled || !storageReady || statusOf(report) === status;
    button.addEventListener("click", () => updateStatus(report, status));
    return button;
  }

  function renderReport(report) {
    const status = statusOf(report);
    const article = document.createElement("article");
    article.className = "admin-report";
    article.dataset.status = status;

    const top = document.createElement("div");
    top.className = "admin-report-top";
    const target = document.createElement("p");
    target.className = "admin-report-url mono";
    target.textContent = report.target;
    const badge = document.createElement("span");
    badge.className = `admin-status is-${status}`;
    badge.textContent = Language.t(`status${status[0].toUpperCase()}${status.slice(1)}`);
    top.append(target, badge);

    const meta = document.createElement("div");
    meta.className = "admin-report-meta";
    const category = document.createElement("span");
    category.textContent = report.category ? categoryLabel(report.category) : Language.t("adminNoCategory");
    const date = document.createElement("time");
    const dateValue = new Date(report.at);
    if (!Number.isNaN(dateValue.getTime())) date.dateTime = dateValue.toISOString();
    date.textContent = formatDate(report.at);
    const source = document.createElement("span");
    source.className = "admin-source";
    source.textContent = Language.t(report.source === "demo" ? "adminSourceDemo" : "adminSourceLocal");
    meta.append(category, date, source);

    const description = document.createElement("p");
    description.className = "admin-report-desc";
    description.textContent = report.desc || Language.t("adminNoDescription");

    const actions = document.createElement("div");
    actions.className = "admin-report-actions";
    actions.append(
      makeButton("adminApprove", "approved", report),
      makeButton("adminReject", "rejected", report)
    );
    article.append(top, meta, description, actions);
    return article;
  }

  function render() {
    const reports = [...DEMO_REPORTS, ...browserReports];
    const query = searchEl.value.trim().toLocaleLowerCase(Language.locale());
    const selectedStatus = filterEl.value;
    const filtered = reports.filter((report) => {
      const status = statusOf(report);
      const matchesStatus = selectedStatus === "all" || status === selectedStatus;
      const searchable = [report.target, report.category, report.desc]
        .join(" ").toLocaleLowerCase(Language.locale());
      return matchesStatus && searchable.includes(query);
    });

    const counts = { total: reports.length, pending: 0, approved: 0, rejected: 0 };
    reports.forEach((report) => counts[statusOf(report)]++);
    $("#statTotal").textContent = String(counts.total);
    $("#statPending").textContent = String(counts.pending);
    $("#statApproved").textContent = String(counts.approved);
    $("#statRejected").textContent = String(counts.rejected);
    listEl.replaceChildren(...filtered.map(renderReport));
    $("#adminEmpty").hidden = filtered.length > 0;
  }

  function updateStatus(report, status) {
    if (!storageReady) return;
    const next = { ...reviews, [report.id]: status };
    try {
      localStorage.setItem(REVIEWS_KEY, JSON.stringify(next));
      reviews = next;
      render();
      $("#adminAnnounce").textContent = Language.t("adminUpdated", {
        status: Language.t(`status${status[0].toUpperCase()}${status.slice(1)}`),
      });
    } catch (error) {
      storageReady = false;
      errorEl.textContent = Language.t("adminStorageError");
      errorEl.hidden = false;
      console.error("Could not save report review.", error);
      render();
    }
  }

  searchEl.addEventListener("input", render);
  filterEl.addEventListener("change", render);
  window.addEventListener("storage", (event) => {
    if (!dashboard.hidden && (event.key === REPORTS_KEY || event.key === REVIEWS_KEY)) {
      loadData();
      render();
    }
  });
  Language.onChange(() => {
    if (loginErrorKey) showLoginError(loginErrorKey);
    if (!storageReady) errorEl.textContent = Language.t("adminStorageError");
    if (!dashboard.hidden) render();
  });

  try {
    if (sessionStorage.getItem(SESSION_KEY) === "authenticated") showDashboard();
  } catch (error) {
    showLoginError("adminSessionError");
    console.error("Could not restore the demo admin session.", error);
  }
})();
