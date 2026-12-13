// Send reports to the server; keep a local receipt for the person submitting.

(() => {
  const REPORTS_KEY = "scamshield_reports";
  const form = $("#reportForm");
  const urlEl = form.elements.subject;
  const catEl = form.elements.category;
  const descEl = form.elements.desc;
  const commitEl = form.elements.commit;
  const success = $("#reportSuccess");
  let submitting = false, failureKey = null, lastReceiptId = null;
  const failMsg = $("#reportFail");

  const PHISHING = "Website giả mạo / đánh cắp đăng nhập";
  const CATEGORIES = [PHISHING, ...SCAM_TYPES, "Khác"];
  function categoryLabel(value) {
    if (value === PHISHING) return Language.t("cat_phishing");
    if (value === "Khác") return Language.t("cat_other");
    return Language.scamType(value);
  }

  function renderCategories() {
    const selected = catEl.value;
    const options = CATEGORIES.map((value) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = categoryLabel(value);
      return option;
    });
    catEl.replaceChildren(...options);
    if (CATEGORIES.includes(selected)) catEl.value = selected;
    renderCategoryList();
  }

  // ---------- Ô chọn tuỳ biến (thay popup gốc của trình duyệt, vốn tràn khỏi màn hình hẹp) ----------
  const catBox = $("#rfCategoryBox");
  const catBtn = $("#rfCategoryBtn");
  const catList = $("#rfCategoryList");
  const catOptions = () => Array.from(catList.children);

  function renderCategoryList() {
    $(".select-value", catBtn).textContent = categoryLabel(catEl.value);
    catList.replaceChildren(...CATEGORIES.map((value) => {
      const item = document.createElement("li");
      item.className = "select-option";
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(value === catEl.value));
      item.tabIndex = -1;
      item.dataset.value = value;
      item.textContent = categoryLabel(value);
      return item;
    }));
  }
  function closeCategories(refocus) {
    if (catList.hidden) return;
    catList.hidden = true;
    catBtn.setAttribute("aria-expanded", "false");
    if (refocus) catBtn.focus();
  }
  function openCategories() {
    if (catBtn.disabled) return;
    catList.hidden = false;
    catList.classList.remove("is-up");
    catBtn.setAttribute("aria-expanded", "true");
    // Lật lên trên nếu phía dưới không đủ chỗ mà phía trên rộng hơn.
    const btnRect = catBtn.getBoundingClientRect();
    const below = innerHeight - btnRect.bottom, above = btnRect.top;
    if (below < catList.offsetHeight + 12 && above > below) catList.classList.add("is-up");
    const current = catOptions().find((o) => o.dataset.value === catEl.value) || catList.firstElementChild;
    current?.focus({ preventScroll: true });
    current?.scrollIntoView({ block: "nearest" });
  }
  function chooseCategory(value) {
    catEl.value = value;
    renderCategoryList();
    closeCategories(true);
    if (errors.desc) validate("desc");
  }

  catBtn.addEventListener("click", () => (catList.hidden ? openCategories() : closeCategories(false)));
  catBtn.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); openCategories(); }
  });
  catList.addEventListener("click", (e) => {
    const option = e.target.closest(".select-option");
    if (option) chooseCategory(option.dataset.value);
  });
  catList.addEventListener("keydown", (e) => {
    const options = catOptions();
    const index = options.indexOf(document.activeElement);
    let next = null;
    if (e.key === "ArrowDown") next = options[Math.min(index + 1, options.length - 1)];
    else if (e.key === "ArrowUp") next = options[Math.max(index - 1, 0)];
    else if (e.key === "Home") next = options[0];
    else if (e.key === "End") next = options[options.length - 1];
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (index >= 0) chooseCategory(options[index].dataset.value); return; }
    else if (e.key === "Escape") { e.preventDefault(); closeCategories(true); return; }
    else if (e.key === "Tab") { closeCategories(false); return; }
    if (next) { e.preventDefault(); next.focus(); }
  });
  document.addEventListener("pointerdown", (e) => { if (!catBox.contains(e.target)) closeCategories(false); });
  catBox.addEventListener("focusout", (e) => { if (e.relatedTarget && !catBox.contains(e.relatedTarget)) closeCategories(false); });

  function renderSavedReports() {
    const saved = getReports();
    const list = $("#savedReportsList");
    list.replaceChildren();
    if (Array.isArray(saved)) {
      for (let i = saved.length - 1; i >= 0; i--) {
        const report = saved[i];
        if (typeof report?.target !== "string") continue;
        const item = document.createElement("li");
        const target = document.createElement("strong");
        const text = document.createElement("p");
        target.textContent = report.target;
        text.textContent = [
          typeof report.category === "string" ? categoryLabel(report.category) : "",
          typeof report.desc === "string" ? report.desc : "",
        ].filter(Boolean).join(" · ");
        const receipt=document.createElement("p");
        receipt.textContent=typeof report.server_id==='string'?Language.t('rfSavedOnServer',{id:report.server_id}):Language.t('rfLocalOnly');
        item.append(target, text, receipt);
        list.append(item);
      }
    }
    $("#savedReportsEmpty").hidden = list.childElementCount > 0;
  }

  function checkSubject() {
    if (!urlEl.value.trim()) return "errUrlEmpty";
    const url = UrlAnalyzer.parse(urlEl.value);
    if (!url) return "errUrlInvalid";
    return url.requestUrl ? null : "errUrlCredentials";
  }

  // ---------- Kiểm tra dữ liệu ----------
  const FIELDS = {
    subject: { el: urlEl, check: checkSubject },
    desc: { el: descEl, check: () => {
      const desc=descEl.value.trim();
      if (!desc) return "errDescEmpty";
      return (catEl.value+"\n"+desc).length>2000 || (catEl.value+"\n"+desc).length<5 ? "errDescLength" : null;
    } },
    commit: { el: commitEl, check: () => (commitEl.checked ? null : "errCommit") },
  };
  const errors = {};

  function setError(name, key) {
    errors[name] = key;
    const { el } = FIELDS[name];
    const msg = $(`#${name}Error`);
    el.setAttribute("aria-invalid", String(Boolean(key)));
    el.closest(".field")?.classList.toggle("has-error", Boolean(key));
    msg.hidden = !key;
    $("span:last-child", msg).textContent = key ? Language.t(key) : "";
  }
  const validate = (name) => { setError(name, FIELDS[name].check()); return !errors[name]; };

  Object.entries(FIELDS).forEach(([name, { el }]) => {
    el.addEventListener(el.type === "checkbox" ? "change" : "input", () => {
      success.hidden = true;
      if (errors[name]) validate(name); // chỉ kiểm tra lại khi trường đang báo lỗi
    });
    if (el.type !== "checkbox") el.addEventListener("blur", () => { if (el.value.trim()) validate(name); });
  });

  function showFailure(key) {
    failureKey=key;failMsg.hidden=!key;
    $("span:last-child",failMsg).textContent=key?Language.t(key):"";
  }
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if(submitting)return;
    showFailure(null);success.hidden=true;
    const names=Object.keys(FIELDS);names.forEach(validate);
    const firstBad=names.find(name=>errors[name]);
    if(firstBad){FIELDS[firstBad].el.focus();return;}
    const target=urlEl.value.trim(),category=catEl.value,desc=descEl.value.trim();
    const url=UrlAnalyzer.parse(target).requestUrl;
    const reason=category+"\n"+desc;
    const button=form.querySelector('button[type="submit"]');
    submitting=true;button.disabled=true;form.setAttribute('aria-busy','true');
    for(const control of [urlEl,catEl,catBtn,descEl,commitEl])control.disabled=true;
    const buttonLabel=button.querySelector('[data-i18n]');
    buttonLabel.removeAttribute('data-i18n');buttonLabel.textContent=Language.t('rfSending');
    try {
      const receipt=await AiApi.report(url,reason);
      const report={type:"url",target,category,desc,at:Date.now(),server_id:receipt.id,status:receipt.status,created_at:receipt.created_at};
      const prev=getReports();
      const locallySaved=store.set(REPORTS_KEY,[...(Array.isArray(prev)?prev:[]),report]);
      form.reset();renderCategories();renderSavedReports();
      $("#savedReports").open=locallySaved;
      $("#reportSuccessScan").href=`index.html?scan=${encodeURIComponent(target)}`;
      success.hidden=false;success.focus();
      lastReceiptId=receipt.id;
      $("#reportReceipt").textContent=Language.t('rfReceipt',{id:lastReceiptId});
      if(!locallySaved)showFailure('rfLocalCopyFail');
    } catch(error) {
      showFailure(error.backendCode==='RATE_LIMITED'||error.status===429?'rfRateLimited':
        error.status===400||error.status===422?'rfInvalidRequest':'rfSendFail');
    } finally {
      submitting=false;button.disabled=false;form.removeAttribute('aria-busy');
      for(const control of [urlEl,catEl,catBtn,descEl,commitEl])control.disabled=false;
      buttonLabel.setAttribute('data-i18n','rfSubmit');buttonLabel.textContent=Language.t('rfSubmit');
    }
  });

  // Điền sẵn khi chuyển từ trang quét: bao-cao.html?kind=url&subject=...
  const params = new URLSearchParams(location.search);
  const kind = params.get("kind");
  if (params.get("subject") && (!kind || kind === "url")) urlEl.value = params.get("subject");

  Language.onChange(() => {
    renderCategories();
    renderSavedReports();
    if(failureKey)showFailure(failureKey);
    if(lastReceiptId)$("#reportReceipt").textContent=Language.t('rfReceipt',{id:lastReceiptId});
    if(submitting)form.querySelector('button[type=submit] span:last-child').textContent=Language.t('rfSending');
    Object.keys(FIELDS).forEach((n) => { if (errors[n]) setError(n, errors[n]); });
  });
  renderCategories();
  renderSavedReports();
})();
