import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const ZHIHU_ORIGIN = "https://openapi.zhihu.com";
const LOCAL_RETURN_ORIGIN = "https://local.tradepilot.invalid";
const CALLBACK_PATH = "/api/auth/zhihu/callback";
const WORKSPACE_PATHS = new Set(["/", "/desk", "/simulator", "/simulator/cases", "/hub", "/timeline"]);
const LOGIN_TTL = 10 * 60;
const SESSION_TTL = 8 * 60 * 60;

export const loginCookie = "__Host-tp-zhihu-login";
export const sessionCookie = "__Host-tp-zhihu-session";
export const privateHeaders = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};
export const cookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax",
  path: "/",
} as const;

const profileSchema = z.object({
  name: z.string().min(1).max(80),
  avatarUrl: z.string().max(600).nullable(),
});
const loginSchema = z.object({
  state: z.string(),
  returnTo: z.string(),
  expiresAt: z.number(),
});
const sessionSchema = z.object({
  profile: profileSchema,
  expiresAt: z.number(),
});

export type ZhihuProfile = z.infer<typeof profileSchema>;

export function zhihuAuthConfig() {
  const appId = process.env.APP_ID?.trim();
  const appKey = process.env.APP_KEY?.trim();
  const accessSecret = process.env.ZHIHU_API_KEY?.trim();
  const redirectUri = process.env.ZHIHU_OAUTH_REDIRECT_URI?.trim();
  const sessionSecret = process.env.AUTH_SESSION_SECRET?.trim();
  if (!appId || !appKey || !accessSecret || !redirectUri || !sessionSecret || Buffer.byteLength(sessionSecret) < 32) {
    return null;
  }

  try {
    const url = new URL(redirectUri);
    if (
      url.protocol !== "https:"
      || url.pathname !== CALLBACK_PATH
      || redirectUri !== url.origin + CALLBACK_PATH
    ) return null;
    return { appId, appKey, accessSecret, redirectUri, origin: url.origin, sessionSecret };
  } catch {
    return null;
  }
}

type AuthConfig = NonNullable<ReturnType<typeof zhihuAuthConfig>>;

export function safeReturnTo(value: string | null): string {
  if (!value?.startsWith("/") || value.length > 1024) return "/desk";
  try {
    const url = new URL(value, LOCAL_RETURN_ORIGIN);
    if (url.origin !== LOCAL_RETURN_ORIGIN || !WORKSPACE_PATHS.has(url.pathname)) return "/desk";
    for (const field of ["state", "code", "authorization_code", "zhihu_login"]) {
      url.searchParams.delete(field);
    }
    return url.pathname + url.search + url.hash;
  } catch {
    return "/desk";
  }
}

function equal(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function signature(encoded: string, secret: string, purpose: string): string {
  return createHmac("sha256", secret).update(purpose + "." + encoded).digest("base64url");
}

function seal(payload: object, secret: string, purpose: string): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return encoded + "." + signature(encoded, secret, purpose);
}

function unseal(value: string | undefined, secret: string, purpose: string): unknown {
  if (!value || value.length > 3000 || !/^[\w-]+\.[\w-]+$/.test(value)) return null;
  const [encoded, mac] = value.split(".");
  if (!equal(mac, signature(encoded, secret, purpose))) return null;
  try {
    return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

export function beginZhihuLogin(config: AuthConfig, returnTo: string) {
  const state = randomBytes(32).toString("base64url");
  const url = new URL("/authorize", ZHIHU_ORIGIN);
  url.search = new URLSearchParams({
    app_id: config.appId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    state,
  }).toString();
  const login = { state, returnTo, expiresAt: Date.now() + LOGIN_TTL * 1000 };
  return { url, value: seal(login, config.sessionSecret, loginCookie), maxAge: LOGIN_TTL };
}

export function readZhihuLogin(value: string | undefined, config: AuthConfig) {
  const result = loginSchema.safeParse(unseal(value, config.sessionSecret, loginCookie));
  return result.success && result.data.expiresAt > Date.now() ? result.data : null;
}

export function matchesZhihuState(returned: string | null, expected: string): boolean {
  return Boolean(returned && equal(returned, expected));
}

export function beginZhihuSession(profile: ZhihuProfile, expiresIn: number, config: AuthConfig) {
  const maxAge = Math.min(SESSION_TTL, expiresIn);
  const expiresAt = Date.now() + maxAge * 1000;
  return {
    value: seal({ profile, expiresAt }, config.sessionSecret, sessionCookie),
    maxAge,
  };
}

export function readZhihuSession(value: string | undefined, config: AuthConfig): ZhihuProfile | null {
  const result = sessionSchema.safeParse(unseal(value, config.sessionSecret, sessionCookie));
  return result.success && result.data.expiresAt > Date.now() ? result.data.profile : null;
}

const envelopeSchema = z.object({
  data: z.unknown().optional(),
  Data: z.unknown().optional(),
  user: z.unknown().optional(),
});
const tokenSchema = z.object({
  access_token: z.string().min(1).max(4096).regex(/^[\x21-\x7e]+$/),
  expires_in: z.coerce.number().int().positive(),
});
const profileFieldsSchema = z.object({
  name: z.string().nullish(),
  Fullname: z.string().nullish(),
  fullname: z.string().nullish(),
  avatar_url: z.string().nullish(),
  AvatarUrl: z.string().nullish(),
});

function zhihuAvatar(value: string | null | undefined): string | null {
  if (!value || value.length > 600) return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password && !url.port
      && (url.hostname === "zhimg.com" || url.hostname.endsWith(".zhimg.com"))) return url.href;
  } catch {
    return null;
  }
  return null;
}

export async function fetchZhihuIdentity(code: string, config: AuthConfig) {
  const options = { cache: "no-store", redirect: "error" } as const;
  const tokenResponse = await fetch(new URL("/access_token", ZHIHU_ORIGIN), {
    ...options,
    method: "POST",
    signal: AbortSignal.timeout(6000),
    body: new URLSearchParams({
      app_id: config.appId,
      app_key: config.appKey,
      grant_type: "authorization_code",
      redirect_uri: config.redirectUri,
      code,
    }),
  });
  if (!tokenResponse.ok) return null;

  const tokenBody: unknown = await tokenResponse.json();
  const tokenEnvelope = envelopeSchema.safeParse(tokenBody);
  const token = tokenSchema.safeParse(tokenEnvelope.data?.data ?? tokenEnvelope.data?.Data ?? tokenBody);
  if (!token.success) return null;

  const profileResponse = await fetch(new URL("/user", ZHIHU_ORIGIN), {
    ...options,
    signal: AbortSignal.timeout(6000),
    headers: {
      Authorization: "Bearer " + config.accessSecret,
      "X-OAuth-Token": token.data.access_token,
      "X-Request-Timestamp": String(Math.floor(Date.now() / 1000)),
    },
  });
  if (!profileResponse.ok) return null;

  const profileBody: unknown = await profileResponse.json();
  const profileEnvelope = envelopeSchema.safeParse(profileBody);
  const source = profileFieldsSchema.safeParse(
    profileEnvelope.data?.data ?? profileEnvelope.data?.Data ?? profileEnvelope.data?.user ?? profileBody,
  );
  const name = [source.data?.name, source.data?.Fullname, source.data?.fullname]
    .find((value) => value?.trim())?.trim().slice(0, 80);
  if (!name) return null;

  return {
    profile: { name, avatarUrl: zhihuAvatar(source.data?.avatar_url ?? source.data?.AvatarUrl) },
    expiresIn: token.data.expires_in,
  };
}
