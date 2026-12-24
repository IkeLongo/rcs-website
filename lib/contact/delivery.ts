import "server-only";

import { render } from "@react-email/render";
import nodemailer from "nodemailer";
import { createElement } from "react";
import { ContactFormSubmissionEmail } from "@/lib/email/contact/contact-form-submission";
import type { ContactSubmission } from "@/lib/contact/submission";

export type DeliveryOutcome = "accepted" | "failed" | "unknown";

export async function sendContactEmail(input: ContactSubmission): Promise<DeliveryOutcome> {
  const { SMTP_HOST, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_CONTACT_EMAIL } = process.env;
  const port = Number(process.env.SMTP_PORT || 587);
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !SMTP_FROM || !SMTP_CONTACT_EMAIL ||
      !Number.isInteger(port) || port < 1 || port > 65535) {
    console.error("[contact] Email configuration is incomplete or invalid.");
    return "failed";
  }

  let html: string;
  try {
    html = await render(createElement(ContactFormSubmissionEmail, {
      name: input.name,
      email: input.email,
      phone: input.phone,
      company: input.company,
      message: input.message,
      submittedAt: new Date().toLocaleString(),
    }));
  } catch {
    console.error("[contact] Email rendering failed.");
    return "failed";
  }

  try {
    const transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port,
      secure: port === 465,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 10000,
    });
    const result = await transporter.sendMail({
      from: SMTP_FROM,
      to: SMTP_CONTACT_EMAIL,
      subject: "New Contact Form Submission",
      html,
    });
    if (Array.isArray(result.accepted) && result.accepted.length > 0) return "accepted";
    if (Array.isArray(result.rejected) && result.rejected.length > 0) return "failed";
    return "unknown";
  } catch (error: unknown) {
    console.error("[contact] Email provider did not confirm acceptance.");
    const responseCode = typeof error === "object" && error !== null && "responseCode" in error
      ? error.responseCode
      : undefined;
    return typeof responseCode === "number" && responseCode >= 400 && responseCode < 600
      ? "failed"
      : "unknown";
  }
}

export async function sendContactToGhl(input: ContactSubmission): Promise<DeliveryOutcome> {
  const url = process.env.GHL_WEBHOOK_URL_CONTACT_FORM;
  if (!url) {
    console.error("[contact] GHL webhook configuration is missing.");
    return "failed";
  }

  const tags = input.smsConsent
    ? ["website-contact-form-inquiry", "sms-consent-given"]
    : ["website-contact-form-inquiry"];
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: input.name,
        email: input.email,
        phone: input.phone,
        company: input.company,
        message: input.message,
        source: "Website Contact Form - Inquiry",
        status: "new",
        smsConsent: input.smsConsent,
        tags,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (response.ok) return "accepted";
    console.error("[contact] GHL webhook did not confirm acceptance.");
    return response.status >= 400 && response.status < 500 && response.status !== 408
      ? "failed"
      : "unknown";
  } catch {
    console.error("[contact] GHL webhook outcome is unknown.");
    return "unknown";
  }
}
