// Đặt sớm class "js" và ngôn ngữ đã chọn để trình đọc màn hình đọc đúng;
// nội dung được dịch bởi js/language.js. Tách ra file ngoài (thay vì script
// inline trong <head>) để Content-Security-Policy giữ được script-src 'self'
// mà không cần 'unsafe-inline'.
document.documentElement.classList.add("js");
try {
  var l = localStorage.getItem("scamshield_language");
  if (l === "en" || l === "vi") document.documentElement.lang = l;
} catch (e) {}
