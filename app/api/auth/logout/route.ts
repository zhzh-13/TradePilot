import { type NextRequest, NextResponse } from "next/server";
import { cookieOptions, loginCookie, privateHeaders, sessionCookie, zhihuAuthConfig } from "@/lib/zhihu-auth";

export function POST(request: NextRequest) {
  const origin = zhihuAuthConfig()?.origin ?? request.nextUrl.origin;
  if (request.headers.get("origin") !== origin) {
    return new NextResponse(null, { status: 403, headers: privateHeaders });
  }

  const response = new NextResponse(null, { status: 204, headers: privateHeaders });
  response.cookies.set(sessionCookie, "", { ...cookieOptions, maxAge: 0 });
  response.cookies.set(loginCookie, "", { ...cookieOptions, maxAge: 0 });
  return response;
}
