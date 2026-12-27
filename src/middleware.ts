/**
 * Fast first gate: no session cookie -> go to /login.
 * The real check (token valid, not expired/revoked, still a member) happens on
 * the server in requireActor(), because middleware cannot reach the database.
 */
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC = [/^\/login(\/.*)?$/, /^\/setup$/, /^\/invite\/[^/]+$/];

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((re) => re.test(pathname))) return NextResponse.next();
  if (!req.cookies.get("cfo_session")) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  const res = NextResponse.next();
  res.headers.set("Cache-Control", "no-store"); // never cache financial pages
  return res;
}

export const config = {
  matcher: ["/((?!_next|favicon.ico|[^?]*\\.(?:css|js|png|jpg|svg|ico|woff2?)).*)"],
};
