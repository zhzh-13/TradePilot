import { readFile } from "node:fs/promises";
import { matchesJfkMail } from "@/lib/desk-records";

export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  const unavailable = () => new Response(null, { status: 404, headers });
  const url = new URL(request.url);
  const file = process.env.TRADEPILOT_JFK_DEMO_MAIL;
  const site = request.headers.get("sec-fetch-site");
  if (!file || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || (site && site !== "same-origin")) {
    return unavailable();
  }
  try {
    const text = await readFile(file, "utf8");
    if (!matchesJfkMail(text)) return unavailable();
    return new Response(text, { headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
  } catch { return unavailable(); }
}
