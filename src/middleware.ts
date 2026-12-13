import { NextRequest, NextResponse } from "next/server";
import { auth0 } from "@/lib/auth0";

export async function middleware(request: NextRequest) {
  const authRes = await auth0.middleware(request);

  // Let Auth0's own routes through always
  if (request.nextUrl.pathname.startsWith("/auth")) {
    return authRes;
  }

  // Public routes — add any others your app has
  const publicRoutes = ["/", "/login", "/register", "/complete-profile", "/verify-email-pending"];
  if (publicRoutes.includes(request.nextUrl.pathname)) {
    return authRes;
  }

  // Dev-only test pages (GPT-Live), plus the public assets they load (avatar model, voice
  // samples), so a local guest test class works without an Auth0 login. The /dev pages
  // themselves 404 outside development; production behaviour is unchanged.
  if (process.env.NODE_ENV === "development" &&
      ["/dev/", "/avatars/", "/audio/"].some((p) => request.nextUrl.pathname.startsWith(p))) {
    return authRes;
  }

  // Everything else (e.g. /dashboard) requires login
  const session = await auth0.getSession(request);
  if (!session) {
    return NextResponse.redirect(`${new URL(request.url).origin}/auth/login`);
  }

  return authRes;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|images/).*)"],
};