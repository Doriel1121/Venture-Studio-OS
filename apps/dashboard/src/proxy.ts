import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, authConfigured, safeNextPath, verifySession } from "@/lib/session";

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (!authConfigured()) return NextResponse.next();

  const secret = process.env.DASHBOARD_SESSION_SECRET ?? "";
  const ok = await verifySession(secret, request.cookies.get(SESSION_COOKIE)?.value);
  const isLogin = pathname === "/login";

  if (isLogin) {
    if (ok) return NextResponse.redirect(new URL("/", request.url));
    return NextResponse.next();
  }

  if (!ok) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", safeNextPath(pathname + request.nextUrl.search));
    return NextResponse.redirect(login);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
