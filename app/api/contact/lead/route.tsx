import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json({
    success: false,
    code: "CLIENT_REFRESH_REQUIRED",
    message: "Please refresh the page before resubmitting your inquiry.",
  }, { status: 409, headers: { "Cache-Control": "no-store" } });
}
