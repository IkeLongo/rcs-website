import { NextResponse } from "next/server";
import { z } from "zod";

export const runtime = "nodejs";

const MAX_BODY_BYTES = 16 * 1024;
const feedbackSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  email: z.preprocess(
    (value) => (typeof value === "string" && !value.trim() ? undefined : value),
    z.string().trim().email().max(254).optional(),
  ),
  rating: z.number().int().min(1).max(5).optional(),
  message: z.string().trim().min(1).max(3000),
  website: z.string().trim().max(200).optional(),
});

export async function POST(request: Request) {
  const contentLength = request.headers.get("content-length");
  if (contentLength && Number(contentLength) > MAX_BODY_BYTES) {
    return NextResponse.json(
      { error: "Request is too large." },
      { status: 413 },
    );
  }
  if (!request.body) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bodyText = "";
  let bodyBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bodyBytes += value.byteLength;
      if (bodyBytes > MAX_BODY_BYTES) {
        await reader.cancel();
        return NextResponse.json(
          { error: "Request is too large." },
          { status: 413 },
        );
      }
      bodyText += decoder.decode(value, { stream: true });
    }
    bodyText += decoder.decode();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = JSON.parse(bodyText);
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const parsed = feedbackSchema.safeParse(body);
  if (!parsed.success || parsed.data.website) {
    return NextResponse.json(
      { error: "Please check your feedback and try again." },
      { status: 400 },
    );
  }

  const webhookUrl = process.env.GHL_WEBHOOK_URL_REVIEW_FEEDBACK?.trim();
  if (!webhookUrl) {
    console.error("[private-feedback] Webhook is not configured.");
    return NextResponse.json(
      { error: "Feedback submission is currently unavailable." },
      { status: 500 },
    );
  }

  const { firstName, lastName, email, rating, message } = parsed.data;
  const payload = {
    firstName,
    lastName,
    email: email ?? "Not provided",
    rating: rating ?? null,
    message,
    submittedAt: new Date().toISOString(),
    source: "review_funnel",
    businessName: "RiverCity Creatives",
    pagePath: "/review/feedback",
  };

  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });

    if (!response.ok) {
      console.error("[private-feedback] Webhook returned an error status.");
      return NextResponse.json(
        { error: "Unable to submit feedback." },
        { status: 502 },
      );
    }
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    console.error(
      timedOut
        ? "[private-feedback] Webhook request timed out."
        : "[private-feedback] Webhook request failed.",
    );
    return NextResponse.json(
      { error: "Unable to confirm feedback submission." },
      { status: timedOut ? 504 : 502 },
    );
  }

  return NextResponse.json({ success: true });
}
