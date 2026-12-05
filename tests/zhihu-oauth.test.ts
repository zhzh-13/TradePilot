import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { NextRequest } from "next/server";
import { createRequire } from "node:module";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  tsconfigPaths: true,
  alias: { "server-only": createRequire(import.meta.url).resolve("server-only") },
});
const { loginCookie, sessionCookie } = await jiti.import<typeof import("../lib/zhihu-auth")>("../lib/zhihu-auth");
const { GET: readSession } = await jiti.import<typeof import("../app/api/auth/me/route")>("../app/api/auth/me/route");
const { POST: logout } = await jiti.import<typeof import("../app/api/auth/logout/route")>("../app/api/auth/logout/route");
const { GET: start } = await jiti.import<typeof import("../app/api/auth/zhihu/start/route")>("../app/api/auth/zhihu/start/route");
const { GET: callback } = await jiti.import<typeof import("../app/api/auth/zhihu/callback/route")>("../app/api/auth/zhihu/callback/route");

const origin = "https://tradepilot-test.example";
const redirectUri = origin + "/api/auth/zhihu/callback";
const tokenFixture = "fixture-token-only";
const profile = { name: "访客示例", avatarUrl: "https://picx.zhimg.com/fixture.png" };

beforeEach(() => {
  process.env.APP_ID = "fixture-app-id";
  process.env.APP_KEY = "fixture-app-key";
  process.env.ZHIHU_API_KEY = "fixture-search-key";
  process.env.ZHIHU_OAUTH_REDIRECT_URI = redirectUri;
  process.env.AUTH_SESSION_SECRET = "fixture-session-signing-secret-for-tests";
});

function request(path: string, cookie?: string) {
  return new NextRequest(origin + path, { headers: cookie ? { cookie } : undefined });
}

function begin(returnTo = "/hub?card=sample#cards") {
  const response = start(request("/api/auth/zhihu/start?returnTo=" + encodeURIComponent(returnTo)));
  const url = new URL(response.headers.get("location")!);
  const value = response.cookies.get(loginCookie)?.value;
  assert.ok(value);
  return { response, url, value, state: url.searchParams.get("state")! };
}

test("missing configuration leaves the application in guest mode", async () => {
  delete process.env.APP_KEY;
  assert.deepEqual(await readSession(request("/api/auth/me")).json(), { enabled: false, user: null });
  const response = start(request("/api/auth/zhihu/start?returnTo=/timeline"));
  assert.equal(response.headers.get("location"), "/timeline");
  assert.equal(response.headers.get("set-cookie"), null);
});

test("authorization uses Zhihu's exact callback and a random browser-bound state", () => {
  const login = begin();
  assert.equal(login.url.origin + login.url.pathname, "https://openapi.zhihu.com/authorize");
  assert.equal(login.url.searchParams.get("redirect_uri"), redirectUri);
  assert.equal(login.url.searchParams.get("app_id"), "fixture-app-id");
  assert.equal(login.url.searchParams.get("response_type"), "code");
  assert.equal(login.url.searchParams.has("app_key"), false);
  assert.match(login.state, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(login.state, begin().state);
  const cookie = login.response.headers.get("set-cookie")!;
  for (const flag of ["HttpOnly", "Secure", "SameSite=lax", "Path=/"]) assert.ok(cookie.includes(flag), flag);
});

test("missing, modified, expired and unsigned OAuth state never exchange a code", async (t) => {
  const exchange = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  const login = begin();
  const path = "/api/auth/zhihu/callback?authorization_code=fixture-one-time-code";
  const cookie = loginCookie + "=" + login.value;
  const scenarios = [
    [path, cookie],
    [path + "&state=invalid", cookie],
    [path + "&state=" + login.state, loginCookie + "=untrusted.invalid"],
    [path + "&state=" + login.state, undefined],
  ] as const;
  for (const [url, incoming] of scenarios) {
    const response = await callback(request(url, incoming));
    assert.match(response.headers.get("location")!, /[?&]zhihu_login=state(?:&|#|$)/);
    assert.equal(response.cookies.has(sessionCookie), false);
    assert.equal(response.cookies.get(loginCookie)?.maxAge, 0);
  }
  t.mock.method(Date, "now", () => Number.MAX_SAFE_INTEGER);
  const expired = await callback(request(path + "&state=" + login.state, cookie));
  assert.match(expired.headers.get("location")!, /zhihu_login=state/);
  assert.equal(exchange.mock.callCount(), 0);
});

test("valid authorization exchanges the code, returns to the workspace and persists only identity", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    if (url.pathname === "/access_token") {
      assert.equal(url.href, "https://openapi.zhihu.com/access_token");
      assert.equal(init.method, "POST");
      assert.equal(init.redirect, "error");
      const form = new URLSearchParams(init.body as URLSearchParams);
      assert.deepEqual(Object.fromEntries(form), {
        app_id: "fixture-app-id",
        app_key: "fixture-app-key",
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code: "fixture-one-time-code",
      });
      return Response.json({ code: 20000, data: { access_token: tokenFixture, expires_in: 3600 } });
    }
    assert.equal(url.href, "https://openapi.zhihu.com/user");
    const headers = new Headers(init.headers);
    assert.equal(headers.get("Authorization"), "Bearer fixture-search-key");
    assert.equal(headers.get("X-OAuth-Token"), tokenFixture);
    assert.match(headers.get("X-Request-Timestamp")!, /^\d+$/);
    return Response.json({ code: 20000, data: { Fullname: profile.name, AvatarUrl: profile.avatarUrl, mobile: "excluded" } });
  });

  const login = begin();
  const response = await callback(request(
    "/api/auth/zhihu/callback?authorization_code=fixture-one-time-code&state=" + login.state,
    loginCookie + "=" + login.value,
  ));
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(response.headers.get("location"), "/hub?card=sample#cards");
  const session = response.cookies.get(sessionCookie)!;
  assert.equal(session.maxAge, 3600);
  assert.equal(session.httpOnly, true);
  assert.equal(session.secure, true);
  const parsedCookie = Buffer.from(session.value.split(".")[0], "base64url").toString("utf8");
  assert.equal(parsedCookie.includes(tokenFixture), false);
  assert.equal(parsedCookie.includes("excluded"), false);
  const me = readSession(request("/api/auth/me", sessionCookie + "=" + session.value));
  assert.equal(me.headers.get("cache-control"), "no-store");
  assert.deepEqual(await me.json(), { enabled: true, user: profile });
  const altered = readSession(request("/api/auth/me", sessionCookie + "=invalid." + session.value.split(".")[1]));
  assert.deepEqual(await altered.json(), { enabled: true, user: null });
  t.mock.method(Date, "now", () => Number.MAX_SAFE_INTEGER);
  const expired = readSession(request("/api/auth/me", sessionCookie + "=" + session.value));
  assert.deepEqual(await expired.json(), { enabled: true, user: null });
});

test("external return URL is rejected and unavailable profile leaves the visitor signed out", async (t) => {
  const login = begin("//unrelated.example/p");
  t.mock.method(globalThis, "fetch", async (url: URL) => url.pathname === "/access_token"
    ? Response.json({ access_token: tokenFixture, expires_in: 600 })
    : Response.json({ code: 40001, message: "fixture provider error" }));
  const response = await callback(request(
    "/api/auth/zhihu/callback?code=fixture-code&state=" + login.state,
    loginCookie + "=" + login.value,
  ));
  assert.equal(response.headers.get("location"), "/desk?zhihu_login=unavailable");
  assert.equal(response.cookies.has(sessionCookie), false);
});

test("same-origin logout clears both cookies and cross-origin POST does not", () => {
  for (const requestOrigin of ["https://unrelated.example", origin]) {
    const response = logout(new NextRequest(origin + "/api/auth/logout", {
      method: "POST",
      headers: { origin: requestOrigin },
    }));
    if (requestOrigin === origin) {
      assert.equal(response.status, 204);
      assert.equal(response.cookies.get(sessionCookie)?.maxAge, 0);
      assert.equal(response.cookies.get(loginCookie)?.maxAge, 0);
    } else {
      assert.equal(response.status, 403);
      assert.equal(response.headers.get("set-cookie"), null);
    }
  }
});
