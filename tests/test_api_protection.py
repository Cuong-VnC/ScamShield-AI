"""B-01 (CORS) và B-02 (rate limit theo IP thật). Không cần mạng hay model."""
import sys
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend" / "src"))

from api_protection import RequestProtection, _client_key, cors_options  # noqa: E402

WEB = "https://gaost25uytingiare.vercel.app"
PROXY = ("10.1.2.3", 5000)


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    for name in ("RENDER", "FORWARDED_ALLOW_IPS", "ALLOWED_ORIGINS"):
        monkeypatch.delenv(name, raising=False)


def make_client():
    app = FastAPI()
    app.add_middleware(RequestProtection)
    app.add_middleware(CORSMiddleware, **cors_options())

    @app.get("/domain-info")
    def domain_info():
        return {"ok": True}

    return TestClient(app)


def scope(*headers, client=PROXY):
    return {"client": client, "headers": [(k.encode(), v.encode()) for k, v in headers]}


@pytest.mark.parametrize("origin", [WEB, "http://localhost:5500", "http://127.0.0.1:8080"])
def test_cors_allows_web_and_local(origin):
    response = make_client().get("/domain-info", headers={"Origin": origin})
    assert response.headers["access-control-allow-origin"] == origin


@pytest.mark.parametrize("origin", [
    "https://evil.example", "https://kiemtratenmien.vercel.app",
    "http://localhost.evil.example", "https://gaost25uytingiare.vercel.app.evil.example",
])
def test_cors_blocks_other_origins(origin):
    client = make_client()
    response = client.get("/domain-info", headers={"Origin": origin})
    assert "access-control-allow-origin" not in response.headers
    preflight = client.options("/domain-info", headers={
        "Origin": origin, "Access-Control-Request-Method": "GET"})
    assert preflight.status_code == 400


def test_cors_origins_come_from_env(monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGINS", " https://a.example/ , https://b.example ")
    assert cors_options()["allow_origins"] == ["https://a.example", "https://b.example"]


def test_two_ips_on_render_have_separate_limits(monkeypatch):
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.setenv("FORWARDED_ALLOW_IPS", "*")  # Render's default
    client = make_client()
    first, second = {"CF-Connecting-IP": "8.8.8.8"}, {"CF-Connecting-IP": "1.1.1.1"}
    codes = [client.get("/domain-info", headers=first).status_code for _ in range(16)]
    assert codes == [200] * 15 + [429]
    assert client.get("/domain-info", headers=second).status_code == 200


def test_429_still_carries_cors_header(monkeypatch):
    monkeypatch.setenv("RENDER", "true")
    client = make_client()
    headers = {"CF-Connecting-IP": "8.8.8.8", "Origin": WEB}
    for _ in range(16):
        response = client.get("/domain-info", headers=headers)
    assert response.status_code == 429
    assert response.headers["access-control-allow-origin"] == WEB


def test_forged_forwarded_for_is_ignored_on_render(monkeypatch):
    monkeypatch.setenv("RENDER", "true")
    keys = {_client_key(scope(("x-forwarded-for", f"9.9.9.{i}, 8.8.8.8"),
                              ("cf-connecting-ip", "8.8.8.8"), client=(f"9.9.9.{i}", 0)))
            for i in range(5)}
    assert keys == {"8.8.8.8"}


@pytest.mark.parametrize("headers", [
    [],
    [("cf-connecting-ip", "not-an-ip")],
    [("cf-connecting-ip", "10.0.0.1")],
    [("cf-connecting-ip", "8.8.8.8"), ("cf-connecting-ip", "1.1.1.1")],
])
def test_bad_render_header_uses_shared_bucket(monkeypatch, headers):
    monkeypatch.setenv("RENDER", "true")
    assert _client_key(scope(*headers)) is None


def test_ipv6_clients_are_grouped_by_64(monkeypatch):
    monkeypatch.setenv("RENDER", "true")
    a = _client_key(scope(("cf-connecting-ip", "2001:4860:4860::8888")))
    b = _client_key(scope(("cf-connecting-ip", "2001:4860:4860::8844")))
    assert a == b == "2001:4860:4860::"


def test_off_render_header_is_not_trusted():
    spoofed = scope(("cf-connecting-ip", "8.8.8.8"), client=("192.168.1.5", 1))
    assert _client_key(spoofed) == "192.168.1.5"


def test_off_render_wildcard_uses_shared_bucket(monkeypatch):
    monkeypatch.setenv("FORWARDED_ALLOW_IPS", "*")
    assert _client_key(scope()) is None
