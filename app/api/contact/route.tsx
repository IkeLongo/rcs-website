import { NextRequest, NextResponse } from "next/server";
import { COOKIE_KEY, safeParsePrefs } from "@/app/components/cookies/lib/consent";
import { MAX_CONTACT_REQUEST_BYTES } from "@/lib/contact/constants";
import { submitContactInquiry } from "@/lib/contact/submission";
import { logContactError } from "@/lib/contact/log";

export const runtime = "nodejs";

function response(body: object, status: number) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const contentType = req.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  const contentEncoding = req.headers.get("content-encoding");
  if (contentType !== "application/json" || (contentEncoding && contentEncoding.toLowerCase() !== "identity")) {
    return response({ success: false, code: "INVALID_REQUEST" }, 400);
  }
  const length = req.headers.get("content-length");
  if (length !== null && !/^\d+$/.test(length)) {
    return response({ success: false, code: "INVALID_REQUEST" }, 400);
  }
  if (length !== null && Number(length) > MAX_CONTACT_REQUEST_BYTES) {
    return response({ success: false, code: "REQUEST_TOO_LARGE" }, 413);
  }
  if (!req.body) return response({ success: false, code: "INVALID_REQUEST" }, 400);

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_CONTACT_REQUEST_BYTES) {
        try {
          await reader.cancel();
        } catch {
          logContactError("Could not cancel an oversized request.");
        }
        return response({ success: false, code: "REQUEST_TOO_LARGE" }, 413);
      }
      chunks.push(value);
    }
  } catch {
    return response({ success: false, code: "INVALID_REQUEST" }, 400);
  } finally {
    reader.releaseLock();
  }

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    return response({ success: false, code: "INVALID_REQUEST" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return response({ success: false, code: "INVALID_REQUEST" }, 400);
  }
  if (!("submissionId" in body) || body.submissionId == null || body.submissionId === "") {
    return response({
      success: false,
      code: "CLIENT_REFRESH_REQUIRED",
      message: "Please refresh the page before resubmitting your inquiry.",
    }, 409);
  }

  const analyticsConsent = safeParsePrefs(req.cookies.get(COOKIE_KEY)?.value)?.analytics === true;
  let result: Awaited<ReturnType<typeof submitContactInquiry>>;
  try {
    result = await submitContactInquiry(body, { analyticsConsent });
  } catch {
    logContactError("Submission workflow failed.");
    return response({ success: false, code: "PERSISTENCE_FAILED" }, 503);
  }
  switch (result.kind) {
    case "captured":
      return response({ success: true, status: "captured" }, 201);
    case "existing":
      return response({ success: true, status: "existing" }, 200);
    case "spam_rejected":
      return response({ success: true, status: "received" }, 200);
    case "validation_failure":
      return response({ success: false, code: "VALIDATION_FAILED" }, 400);
    case "submission_conflict":
      return response({ success: false, code: "SUBMISSION_CONFLICT" }, 409);
    case "persistence_failure":
      return response({ success: false, code: "PERSISTENCE_FAILED" }, 503);
  }
}
