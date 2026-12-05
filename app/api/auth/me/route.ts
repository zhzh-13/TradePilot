import type { NextRequest } from "next/server";
import { privateHeaders, readZhihuSession, sessionCookie, zhihuAuthConfig } from "@/lib/zhihu-auth";

export function GET(request: NextRequest) {
  const config = zhihuAuthConfig();
  const user = config ? readZhihuSession(request.cookies.get(sessionCookie)?.value, config) : null;
  return Response.json({ enabled: Boolean(config), user }, { headers: privateHeaders });
}
