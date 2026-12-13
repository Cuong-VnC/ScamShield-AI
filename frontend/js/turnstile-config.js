// Site key công khai cho quét URL và báo cáo Client; không phải secret key.
// Secret tương ứng chỉ đặt ở TURNSTILE_SECRET_KEY trên backend.
// Preview local có thể thay site key trong phản hồi HTTP để dùng khóa test;
// site key thật trong source không thay đổi.
window.TURNSTILE_SITEKEY = "0x4AAAAAAGtFPQnwxe0NO0Qo";

// Render thủ công mọi phần tử [data-turnstile] trên trang bằng sitekey ở trên.
// Script Turnstile (challenges.cloudflare.com) nạp async nên chờ tối đa ~15 giây;
// Trang quét chặn gửi API khi chưa có token; backend vẫn kiểm tra token độc lập.
(function () {
  var widgetIds = [];
  var deadline = Date.now() + 15000;

  function renderAll() {
    var boxes = document.querySelectorAll("[data-turnstile]");
    if (!boxes.length) return;
    if (!window.turnstile || typeof window.turnstile.render !== "function") {
      if (Date.now() < deadline) setTimeout(renderAll, 250);
      return;
    }
    boxes.forEach(function (box) {
      if (box.dataset.turnstileDeferred && box.closest('[hidden]')) return;
      if (box.dataset.turnstileRendered) return;
      box.dataset.turnstileRendered = "1";
      try {
        widgetIds.push(window.turnstile.render(box, {
          sitekey: window.TURNSTILE_SITEKEY,
          theme: box.dataset.turnstileTheme || "auto",
          size: box.dataset.turnstileSize === "responsive" && box.clientWidth < 300 ? "compact" : "normal",
          language: document.documentElement.lang === "en" ? "en" : "vi",
          callback: function (token) { box.dispatchEvent(new CustomEvent('turnstile-status', {detail:{status:'success',token:token}})); },
          'error-callback': function () { box.dispatchEvent(new CustomEvent('turnstile-status', {detail:{status:'error'}})); },
          'expired-callback': function () { box.dispatchEvent(new CustomEvent('turnstile-status', {detail:{status:'expired'}})); },
        }));
      } catch (e) {
        delete box.dataset.turnstileRendered;
        box.dispatchEvent(new CustomEvent('turnstile-status', {detail:{status:'error'}}));
      }
    });
  }

  // Token Turnstile chỉ dùng một lần: gọi sau mỗi lần submit (thành công hay
  // thất bại) để widget cấp token mới cho lần gửi tiếp theo.
  window.resetTurnstileWidgets = function () {
    if (!window.turnstile || typeof window.turnstile.reset !== "function") return;
    try {
      if (widgetIds.length) widgetIds.forEach(function (id) { window.turnstile.reset(id); });
      else window.turnstile.reset();
    } catch (e) { /* không có widget thì thôi */ }
  };

  window.renderTurnstileWidgets = function (options) {
    if (options?.reloadScript && !window.turnstile) {
      var src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
      document.querySelectorAll('script[src="' + src + '"]').forEach(function (script) { script.remove(); });
      var script = document.createElement('script');
      script.src = src;
      script.async = true;
      document.head.appendChild(script);
    }
    deadline = Date.now() + 15000;
    renderAll();
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", renderAll);
  } else {
    renderAll();
  }
})();
