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

  function categoryLabel(value) {
    if (value === PHISHING_REPORT_CATEGORY) return Language.t("cat_phishing");
    if (value === OTHER_REPORT_CATEGORY) return Language.t("cat_other");
    return Language.scamType(value);
  }

  function renderCategories() {
    const selected = catEl.value;
    const options = REPORT_CATEGORIES.map((value) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = categoryLabel(value);
      return option;
    });
    catEl.replaceChildren(...options);
    if (REPORT_CATEGORIES.includes(selected)) catEl.value = selected;
  }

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
    for(const control of [urlEl,catEl,descEl,commitEl])control.disabled=true;
    const buttonLabel=button.querySelector('[data-i18n]');
    buttonLabel.removeAttribute('data-i18n');buttonLabel.textContent=Language.t('rfSending');
    try {
      // Token Turnstile từ widget trong form (rỗng nếu widget không tải được —
      // backend quyết định chấp nhận hay trả CAPTCHA_REQUIRED).
      const captchaToken=document.querySelector('[name="cf-turnstile-response"]')?.value||'';
      const receipt=await AiApi.report(url,reason,captchaToken);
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
      showFailure(error.backendCode==='CAPTCHA_REQUIRED'||error.backendCode==='CAPTCHA_FAILED'||error.status===403?'rfCaptchaFailed':
        error.backendCode==='RATE_LIMITED'||error.status===429?'rfRateLimited':
        error.status===400||error.status===422?'rfInvalidRequest':'rfSendFail');
    } finally {
      // Token Turnstile chỉ dùng một lần: reset widget sau mỗi lần gửi.
      window.resetTurnstileWidgets?.();
      submitting=false;button.disabled=false;form.removeAttribute('aria-busy');
      for(const control of [urlEl,catEl,descEl,commitEl])control.disabled=false;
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
