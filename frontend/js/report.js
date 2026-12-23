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

  // ---------- Ảnh minh chứng ----------
  // Ảnh được vẽ lại qua canvas: thu nhỏ, nén JPEG và bỏ toàn bộ metadata (EXIF/GPS)
  // trước khi gửi. Kết quả là data URL (CSP của site chỉ cho img-src 'self' data:).
  const MAX_IMAGES = 3;
  const MAX_INPUT_BYTES = 20 * 1024 * 1024;
  const MAX_OUTPUT_BYTES = 1400 * 1024; // backend nhận tối đa 1.5 MB mỗi ảnh
  const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
  const imageInput = $("#rfImages");
  const imageDrop = $(".image-drop", form);
  const imagePreview = $("#rfImagePreview");
  let images = [], imagesBusy = false, imageErrorKey = null;

  function setImageError(key) {
    imageErrorKey = key;
    const msg = $("#imagesError");
    msg.hidden = !key;
    $("span:last-child", msg).textContent = key ? Language.t(key) : "";
    imageInput.closest(".field").classList.toggle("has-error", Boolean(key));
  }

  function renderImages() {
    imagePreview.replaceChildren(...images.map((src, index) => {
      const item = document.createElement("li");
      const img = document.createElement("img");
      img.src = src;
      img.alt = Language.t("rfImageAlt", { n: index + 1 });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.dataset.removeImage = String(index);
      remove.setAttribute("aria-label", Language.t("rfImageRemove", { n: index + 1 }));
      remove.textContent = "×";
      remove.disabled = submitting;
      item.append(img, remove);
      return item;
    }));
    imagePreview.hidden = images.length === 0;
    const full = images.length >= MAX_IMAGES;
    imageInput.disabled = full || submitting || imagesBusy;
    imageDrop.classList.toggle("is-disabled", imageInput.disabled);
  }

  const dataUrlBytes = (url) => Math.floor((url.length - url.indexOf(",") - 1) * 3 / 4);

  function readAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  async function decodeImage(file) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch {}
    }
    const img = new Image();
    img.src = await readAsDataUrl(file);
    await img.decode();
    return img;
  }

  async function compressImage(file) {
    const source = await decodeImage(file);
    const width = source.width, height = source.height;
    if (!width || !height) throw new Error("empty image");
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    for (const [maxSide, quality] of [[1600, .82], [1280, .75], [1024, .7], [800, .65]]) {
      const scale = Math.min(1, maxSide / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      ctx.fillStyle = "#fff"; // nền trắng cho ảnh PNG/WebP trong suốt khi chuyển sang JPEG
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL("image/jpeg", quality);
      if (url.startsWith("data:image/jpeg;base64,") && dataUrlBytes(url) <= MAX_OUTPUT_BYTES) {
        source.close?.();
        return url;
      }
    }
    source.close?.();
    throw new Error("image too large");
  }

  imageInput.addEventListener("change", async () => {
    const files = [...imageInput.files];
    imageInput.value = "";
    if (!files.length || imagesBusy) return;
    success.hidden = true;
    setImageError(null);
    if (images.length + files.length > MAX_IMAGES) setImageError("errImagesMax");
    imagesBusy = true; renderImages();
    try {
      for (const file of files.slice(0, MAX_IMAGES - images.length)) {
        if (!IMAGE_TYPES.includes(file.type)) { setImageError("errImageType"); continue; }
        if (file.size > MAX_INPUT_BYTES) { setImageError("errImageTooLarge"); continue; }
        try { images.push(await compressImage(file)); }
        catch { setImageError("errImageRead"); }
      }
    } finally {
      imagesBusy = false; renderImages();
    }
  });

  imagePreview.addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-image]");
    if (!button || submitting) return;
    images.splice(Number(button.dataset.removeImage), 1);
    setImageError(null);
    renderImages();
    (imageInput.disabled ? imagePreview.querySelector("button") : imageInput)?.focus();
  });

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
    if(submitting||imagesBusy)return;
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
    renderImages();
    const buttonLabel=button.querySelector('[data-i18n]');
    buttonLabel.removeAttribute('data-i18n');buttonLabel.textContent=Language.t('rfSending');
    try {
      // Token Turnstile từ widget trong form (rỗng nếu widget không tải được —
      // backend quyết định chấp nhận hay trả CAPTCHA_REQUIRED).
      const captchaToken=document.querySelector('[name="cf-turnstile-response"]')?.value||'';
      const receipt=await AiApi.report(url,reason,captchaToken,images);
      // Biên nhận cục bộ chỉ ghi số ảnh, không lưu ảnh (localStorage có giới hạn dung lượng).
      const report={type:"url",target,category,desc,images:images.length,at:Date.now(),server_id:receipt.id,status:receipt.status,created_at:receipt.created_at};
      const prev=getReports();
      const locallySaved=store.set(REPORTS_KEY,[...(Array.isArray(prev)?prev:[]),report]);
      form.reset();images=[];setImageError(null);renderCategories();renderSavedReports();
      $("#savedReports").open=locallySaved;
      $("#reportSuccessScan").href=`index.html?scan=${encodeURIComponent(target)}`;
      success.hidden=false;success.focus();
      lastReceiptId=receipt.id;
      $("#reportReceipt").textContent=Language.t('rfReceipt',{id:lastReceiptId});
      if(!locallySaved)showFailure('rfLocalCopyFail');
    } catch(error) {
      showFailure(error.backendCode==='CAPTCHA_REQUIRED'||error.backendCode==='CAPTCHA_FAILED'||error.status===403?'rfCaptchaFailed':
        error.backendCode==='RATE_LIMITED'||error.status===429?'rfRateLimited':
        images.length&&(error.backendCode==='INVALID_IMAGE'||error.status===413)?'rfImageRejected':
        error.status===400||error.status===422?'rfInvalidRequest':'rfSendFail');
    } finally {
      // Token Turnstile chỉ dùng một lần: reset widget sau mỗi lần gửi.
      window.resetTurnstileWidgets?.();
      submitting=false;button.disabled=false;form.removeAttribute('aria-busy');
      for(const control of [urlEl,catEl,descEl,commitEl])control.disabled=false;
      renderImages();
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
    if (imageErrorKey) setImageError(imageErrorKey);
    renderImages();
  });
  renderCategories();
  renderSavedReports();
})();
