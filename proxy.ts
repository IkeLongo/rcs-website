// middleware.ts
import { NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import type { NextRequest } from "next/server";
import { isSensitiveAnalyticsUrl } from "@/lib/analytics/eligibility";

export async function proxy(req: NextRequest) {
  const response = NextResponse.next();
  if (isSensitiveAnalyticsUrl(req.nextUrl)) {
    response.headers.set("Referrer-Policy", "no-referrer");
  }

  const { pathname } = req.nextUrl;
  const isProtectedRoute =
    pathname === "/dashboard" ||
    pathname === "/admin/dashboard";
  if (!isProtectedRoute) return response;

  const secret = process.env.AUTH_SECRET;

  // If you haven't set AUTH_SECRET in Netlify, this can cause weird failures.
  // Bail safely rather than erroring.
  if (!secret) return response;

  const token = await getToken({ req, secret });

  // Keep authorization checks limited to the original protected endpoints.
  if (!token && (pathname === "/dashboard" || pathname === "/admin/dashboard")) {
    const redirect = NextResponse.redirect(new URL("/login", req.url));
    if (isSensitiveAnalyticsUrl(req.nextUrl)) {
      redirect.headers.set("Referrer-Policy", "no-referrer");
    }
    return redirect;
  }

  const roleName = token?.role_name;

  if (pathname === "/dashboard" && roleName === "Admin") {
    const redirect = NextResponse.redirect(new URL("/admin/dashboard", req.url));
    if (isSensitiveAnalyticsUrl(req.nextUrl)) {
      redirect.headers.set("Referrer-Policy", "no-referrer");
    }
    return redirect;
  }

  if (pathname === "/admin/dashboard" && roleName !== "Admin") {
    const redirect = NextResponse.redirect(new URL("/dashboard", req.url));
    if (isSensitiveAnalyticsUrl(req.nextUrl)) {
      redirect.headers.set("Referrer-Policy", "no-referrer");
    }
    return redirect;
  }

  return response;
}

export const config = {
  matcher: [
    "/api/seo/report.pdf",
    "/api/newsletter/report.pdf",
    "/((?!api|_next/static|_next/image|favicon.ico).*)",
  ],
};
