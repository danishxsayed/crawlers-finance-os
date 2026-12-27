/**
 * Fast first gate: no session cookie -> go to /login.
 * The real check (token valid, not expired/revoked, still a member) happens on
 * the server in requireActor(), because middleware cannot reach the database.
 */
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC = [/^\/login(\/.*)?$/, /^\/setup$/, /^\/invite\/[^/]+$/];

/**
 * Behind Nginx the app itself listens on 127.0.0.1:<port>, so req.nextUrl has
 * that internal address. Build redirects from the host and scheme Nginx forwards,
 * so the browser stays on the public subdomain.
 */
function publicUrl(req: NextRequest, path: string) {
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol.replace(":", "");
  if (!host) {
    const url = req.nextUrl.clone();
    url.pathname = path;
    url.search = "";
    return url;
  }
  return new URL(path, `${proto}://${host}`);
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((re) => re.test(pathname))) return NextResponse.next();
  if (!req.cookies.get("cfo_session")) {
    return NextResponse.redirect(publicUrl(req, "/login"));
  }
  const res = NextResponse.next();
  res.headers.set("Cache-Control", "no-store"); // never cache financial pages
  return res;
}

export const config = {
  matcher: ["/((?!_next|favicon.ico|[^?]*\\.(?:css|js|png|jpg|svg|ico|woff2?)).*)"],
};
