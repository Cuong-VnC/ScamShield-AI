// Test đơn vị cho url-sanitize.js (S-5) — chạy: node --test tests/sanitize.test.mjs
// url-sanitize.js là file thuần không dùng chrome API; nó export qua
// module.exports (có guard) nên import được trong Node, đồng thời nạp được
// bằng importScripts trong service worker và thẻ <script> trong popup.
import { test } from "node:test";
import assert from "node:assert/strict";
import sanitize from "../url-sanitize.js";

const { sanitizeUrlForCheck, isSensitiveUrl } = sanitize;

test("cắt query chứa token, giữ scheme + host + path", () => {
    assert.equal(
        sanitizeUrlForCheck("https://example.com/reset?token=abc123&email=a@b.c"),
        "https://example.com/reset"
    );
    assert.equal(
        sanitizeUrlForCheck("https://bank.example/transfer?session=xyz&amount=100"),
        "https://bank.example/transfer"
    );
});

test("cắt fragment (kể cả fragment chứa token kiểu OAuth implicit flow)", () => {
    assert.equal(
        sanitizeUrlForCheck("https://example.com/callback#access_token=secret&state=1"),
        "https://example.com/callback"
    );
    assert.equal(
        sanitizeUrlForCheck("https://example.com/page?a=1#section"),
        "https://example.com/page"
    );
});

test("path giữ nguyên, kể cả path sâu và trang gốc", () => {
    assert.equal(
        sanitizeUrlForCheck("https://example.com/a/b/c-d_e.html?x=1"),
        "https://example.com/a/b/c-d_e.html"
    );
    assert.equal(sanitizeUrlForCheck("https://example.com"), "https://example.com/");
    assert.equal(sanitizeUrlForCheck("http://sub.example.co.uk:8080/p?q=1"), "http://sub.example.co.uk:8080/p");
});

test("cắt cả userinfo nếu URL có dạng user:pass@host", () => {
    assert.equal(
        sanitizeUrlForCheck("https://user:pass@example.com/private?x=1"),
        "https://example.com/private"
    );
});

test("scheme không phải http/https trả null", () => {
    for (const u of [
        "chrome://extensions/",
        "chrome-extension://abcdef/popup.html",
        "file:///etc/passwd",
        "about:blank",
        "javascript:alert(1)",
        "data:text/html,hi",
        "ftp://example.com/file",
        "ws://example.com/socket",
    ]) {
        assert.equal(sanitizeUrlForCheck(u), null, u);
    }
});

test("URL không hợp lệ / không phải chuỗi trả null", () => {
    for (const u of ["", "not a url", "example.com/no-scheme", null, undefined, 42, {}]) {
        assert.equal(sanitizeUrlForCheck(u), null, String(u));
    }
});

test("URL nhạy cảm bị nhận diện để bỏ qua kiểm tra tự động", () => {
    for (const u of [
        "https://example.com/reset-password?token=abc",
        "https://example.com/password-reset/confirm",
        "https://example.com/auth/callback?code=abc",
        "https://example.com/login",
        "https://example.com/user/Login?next=/home",
        "https://example.com/oauth/authorize?client_id=1",
        "https://example.com/oauth2/token",
        "https://example.com/verify-email?code=123456",
        "https://example.com/confirm?token=abc",
        "https://example.com/magic-link/xyz",
        "https://example.com/RESET-PASSWORD",
    ]) {
        assert.equal(isSensitiveUrl(u), true, u);
    }
});

test("URL thường không bị coi là nhạy cảm", () => {
    for (const u of [
        "https://example.com/",
        "https://example.com/products/shoes?color=red",
        "https://example.com/blog/how-to-login-safely", // chứa 'login' nhưng không có '/login'
        "https://example.com/authors/jane", // '/auth' nhưng không phải '/auth/'
        "https://news.example/article/123",
    ]) {
        assert.equal(isSensitiveUrl(u), false, u);
    }
});

test("kết quả cắt không bao giờ chứa '?' hay '#'", () => {
    const out = sanitizeUrlForCheck("https://example.com/p?token=t#frag");
    assert.ok(!out.includes("?") && !out.includes("#") && !out.includes("token"));
});
