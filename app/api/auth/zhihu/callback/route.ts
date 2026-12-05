import { type NextRequest, NextResponse } from "next/server";
import {
  beginZhihuSession,
  cookieOptions,
  fetchZhihuIdentity,
  loginCookie,
  matchesZhihuState,
  privateHeaders,
  readZhihuLogin,
  safeReturnTo,
  sessionCookie,
  zhihuAuthConfig,
} from "@/lib/zhihu-auth";

function back(returnTo: string, issue?: "state" | "cancelled" | "unavailable") {
  const url = new URL(returnTo, "https://local.tradepilot.invalid");
  if (issue) url.searchParams.set("zhihu_login", issue);
  const location = url.pathname + url.search + url.hash;
  const response = new NextResponse(null, { status: 303, headers: { ...privateHeaders, Location: location } });
  response.cookies.set(loginCookie, "", { ...cookieOptions, maxAge: 0 });
  return response;
}

export async function GET(request: NextRequest) {
  const config = zhihuAuthConfig();
  if (!config) return back("/desk", "unavailable");

  const login = readZhihuLogin(request.cookies.get(loginCookie)?.value, config);
  const returnTo = safeReturnTo(login?.returnTo ?? null);
  const params = request.nextUrl.searchParams;
  if (!login || !matchesZhihuState(params.get("state"), login.state)) return back(returnTo, "state");

  const code = params.get("authorization_code") ?? params.get("code");
  if (params.has("error") || !code || code.length > 2048) return back(returnTo, "cancelled");

  try {
    const identity = await fetchZhihuIdentity(code, config);
    if (!identity) return back(returnTo, "unavailable");

    const session = beginZhihuSession(identity.profile, identity.expiresIn, config);
    const response = back(returnTo);
    response.cookies.set(sessionCookie, session.value, { ...cookieOptions, maxAge: session.maxAge });
    return response;
  } catch {
    return back(returnTo, "unavailable");
  }
}
