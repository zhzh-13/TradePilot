import { type NextRequest, NextResponse } from "next/server";
import {
  beginZhihuLogin,
  cookieOptions,
  loginCookie,
  privateHeaders,
  safeReturnTo,
  zhihuAuthConfig,
} from "@/lib/zhihu-auth";

export function GET(request: NextRequest) {
  const returnTo = safeReturnTo(request.nextUrl.searchParams.get("returnTo"));
  const config = zhihuAuthConfig();
  if (!config) return new NextResponse(null, { status: 303, headers: { ...privateHeaders, Location: returnTo } });

  const { url, value, maxAge } = beginZhihuLogin(config, returnTo);
  const response = NextResponse.redirect(url, { status: 303, headers: privateHeaders });
  response.cookies.set(loginCookie, value, { ...cookieOptions, maxAge });
  return response;
}
