import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export function proxy(req: NextRequest) {
  const auth_cookie = process.env.COOKIE_NAME;
  if (!auth_cookie) throw new Error("COOKIE_NAME env var is not set");

  const token = req.cookies.get(auth_cookie)?.value;

  if (!token) {
    const from = req.nextUrl.pathname + req.nextUrl.search;
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("from", from);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!login|legal|api|_next/static|_next/image|favicon.ico|manifest.webmanifest|robots.txt|mu.png|mu.jpg|$).*)",
  ],
};
