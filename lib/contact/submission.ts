import "server-only";

import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { z } from "zod";
import { attributionConfig } from "@/lib/analytics/attribution-config";
import { isAnalyticsPageEligible, isAnalyticsReferrerSafe, isSafeAnalyticsText } from "@/lib/analytics/eligibility";
import { ovhPool, withTx } from "@/lib/db/mysql";
import { sendContactEmail, sendContactToGhl, type DeliveryOutcome } from "@/lib/contact/delivery";

const SMS_CONSENT_VERSION = "contact-form-v1";

const safeCampaign = <T extends [string, ...string[]] | readonly [string, ...string[]]>(values: T) =>
  z.enum(values).refine(isSafeAnalyticsText);

const attributionSchema = z.object({
  utm_source: safeCampaign(attributionConfig.sources).nullable(),
  utm_medium: safeCampaign(attributionConfig.mediums).nullable(),
  utm_campaign: safeCampaign(attributionConfig.campaigns).nullable(),
  utm_content: safeCampaign(attributionConfig.contents).nullable(),
  landing_page: z.enum(attributionConfig.landingPages).refine(
    (path) => isAnalyticsPageEligible(new URL(path, "https://rivercitycreatives.com")),
  ),
  referring_domain: z.union([z.enum(attributionConfig.referringDomains), z.literal("other")])
    .nullable()
    .refine((domain) => !domain || domain === "other" || isAnalyticsReferrerSafe(`https://${domain}/`)),
  captured_at: z.string().refine((value) => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
        Number(value.slice(0, 4)) < 1000) return false;
    const date = new Date(value);
    return !Number.isNaN(date.getTime()) && date.toISOString() === value;
  }),
}).strict();

const requiredText = (limit: number) => z.string().trim().min(1)
  .refine((value) => value.isWellFormed() && Array.from(value).length <= limit);

const submissionSchema = z.object({
  submissionId: z.string().uuid().transform((value) => value.toLowerCase()),
  name: requiredText(100),
  email: z.string().trim().email().max(100).transform((value) => value.toLowerCase()),
  phone: z.string().trim().max(20)
    .refine((value) => /^(?:\(\d{3}\)[ .-]?|\d{3}[ .-]?)\d{3}[ .-]?\d{4}$/.test(value))
    .transform((value) => value.replace(/\D/g, "")),
  company: requiredText(100),
  message: z.string().transform((value) => value.replace(/\r\n?/g, "\n"))
    .refine((value) => value.isWellFormed() && value.trim().length > 0 &&
      Buffer.byteLength(value, "utf8") <= 65535),
  smsConsent: z.boolean(),
  attribution: z.unknown().optional(),
  _hp: z.string().optional(),
  _t: z.number(),
}).strict();

type Attribution = z.infer<typeof attributionSchema>;

export type ContactSubmission = {
  submissionId: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  message: string;
  smsConsent: boolean;
  attribution: Attribution | null;
};

type DeliveryStatus = "pending" | "processing" | DeliveryOutcome;
type DeliveryResult = { status: DeliveryStatus; trackingError?: true };

export type ContactSubmissionResult =
  | { kind: "captured"; submissionId: string; email: DeliveryResult; ghl: DeliveryResult }
  | { kind: "existing"; submissionId: string; email: DeliveryResult; ghl: DeliveryResult }
  | { kind: "validation_failure"; fields: string[] }
  | { kind: "spam_rejected" }
  | { kind: "submission_conflict"; submissionId: string }
  | { kind: "persistence_failure" };

interface InquiryRow extends RowDataPacket {
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  message: string;
  sms_consent: number;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  landing_page: string | null;
  referring_domain: string | null;
  attribution_captured_at: string | null;
  email_status: DeliveryStatus;
  ghl_status: DeliveryStatus;
}

class DuplicateSubmission extends Error {}

function isDuplicateEntry(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ER_DUP_ENTRY";
}

function mysqlTimestamp(iso: string): string {
  return iso.replace("T", " ").replace("Z", "");
}

function isoTimestamp(value: string | null): string | null {
  if (value === null) return null;
  const parsed = new Date(`${value.replace(" ", "T")}Z`);
  if (Number.isNaN(parsed.getTime())) throw new Error("Invalid stored attribution timestamp");
  return parsed.toISOString();
}

async function findInquiry(conn: PoolConnection, submissionId: string): Promise<InquiryRow | null> {
  const [rows] = await conn.execute<InquiryRow[]>(
    `SELECT name, email, phone, company, message, sms_consent,
            utm_source, utm_medium, utm_campaign, utm_content, landing_page,
            referring_domain, attribution_captured_at, email_status, ghl_status
       FROM contact_inquiries WHERE submission_id = ?`,
    [submissionId],
  );
  return rows[0] ?? null;
}

function equivalent(row: InquiryRow, input: ContactSubmission): boolean {
  const attribution = input.attribution;
  return row.name === input.name && row.email === input.email &&
    row.phone === input.phone && row.company === input.company &&
    row.message === input.message && Number(row.sms_consent) === Number(input.smsConsent) &&
    row.utm_source === (attribution?.utm_source ?? null) &&
    row.utm_medium === (attribution?.utm_medium ?? null) &&
    row.utm_campaign === (attribution?.utm_campaign ?? null) &&
    row.utm_content === (attribution?.utm_content ?? null) &&
    row.landing_page === (attribution?.landing_page ?? null) &&
    row.referring_domain === (attribution?.referring_domain ?? null) &&
    isoTimestamp(row.attribution_captured_at) === (attribution?.captured_at ?? null);
}

function existingResult(row: InquiryRow, input: ContactSubmission): ContactSubmissionResult {
  if (!equivalent(row, input)) return { kind: "submission_conflict", submissionId: input.submissionId };
  return {
    kind: "existing",
    submissionId: input.submissionId,
    email: { status: row.email_status },
    ghl: { status: row.ghl_status },
  };
}

async function capture(input: ContactSubmission): Promise<InquiryRow | null> {
  return withTx(async (conn) => {
    const existing = await findInquiry(conn, input.submissionId);
    if (existing) return existing;

    const [contact] = await conn.execute<ResultSetHeader>(
      `INSERT INTO contacts (name, email, phone, company, source, status)
       VALUES (?, ?, ?, ?, '', 'new')
       ON DUPLICATE KEY UPDATE
         id = LAST_INSERT_ID(id),
         name = IF(VALUES(name) <> '', VALUES(name), name),
         phone = IF(VALUES(phone) <> '', VALUES(phone), phone),
         company = IF(VALUES(company) <> '', VALUES(company), company)`,
      [input.name, input.email, input.phone, input.company],
    );
    if (!Number.isInteger(contact.insertId) || contact.insertId <= 0) {
      throw new Error("Contact upsert did not return an ID");
    }

    const a = input.attribution;
    try {
      await conn.execute<ResultSetHeader>(
        `INSERT INTO contact_inquiries
           (contact_id, submission_id, name, email, phone, company, message,
            sms_consent, sms_consented_at, sms_consent_version,
            utm_source, utm_medium, utm_campaign, utm_content, landing_page,
            referring_domain, attribution_captured_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, IF(? = 1, UTC_TIMESTAMP(3), NULL), ?,
                 ?, ?, ?, ?, ?, ?, ?)`,
        [
          contact.insertId, input.submissionId, input.name, input.email, input.phone,
          input.company, input.message, Number(input.smsConsent), Number(input.smsConsent),
          input.smsConsent ? SMS_CONSENT_VERSION : null,
          a?.utm_source ?? null, a?.utm_medium ?? null, a?.utm_campaign ?? null,
          a?.utm_content ?? null, a?.landing_page ?? null, a?.referring_domain ?? null,
          a ? mysqlTimestamp(a.captured_at) : null,
        ],
      );
    } catch (error: unknown) {
      if (isDuplicateEntry(error)) throw new DuplicateSubmission();
      throw error;
    }
    return null;
  });
}

async function deliver(
  input: ContactSubmission,
  channel: "email" | "ghl",
  send: (submission: ContactSubmission) => Promise<DeliveryOutcome>,
): Promise<DeliveryResult> {
  // The column names are selected internally, never from request data.
  const status = channel === "email" ? "email_status" : "ghl_status";
  const attemptedAt = channel === "email" ? "email_last_attempt_at" : "ghl_last_attempt_at";
  try {
    const [updated] = await ovhPool.execute<ResultSetHeader>(
      `UPDATE contact_inquiries SET ${status} = 'processing', ${attemptedAt} = UTC_TIMESTAMP(3)
       WHERE submission_id = ? AND ${status} = 'pending'`,
      [input.submissionId],
    );
    if (updated.affectedRows !== 1) throw new Error("Delivery was not claimed");
  } catch {
    console.error(`[contact] Could not record ${channel} delivery attempt.`);
    return { status: "unknown", trackingError: true };
  }

  let outcome: DeliveryOutcome;
  try {
    outcome = await send(input);
  } catch {
    console.error(`[contact] ${channel} delivery outcome is unknown.`);
    outcome = "unknown";
  }
  try {
    const [updated] = await ovhPool.execute<ResultSetHeader>(
      `UPDATE contact_inquiries SET ${status} = ?
       WHERE submission_id = ? AND ${status} = 'processing'`,
      [outcome, input.submissionId],
    );
    if (updated.affectedRows !== 1) throw new Error("Delivery outcome was not recorded");
    return { status: outcome };
  } catch {
    console.error(`[contact] Could not record ${channel} delivery outcome.`);
    return { status: "unknown", trackingError: true };
  }
}

export async function submitContactInquiry(
  value: unknown,
  options?: { analyticsConsent?: boolean },
): Promise<ContactSubmissionResult> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { kind: "validation_failure", fields: ["body"] };
  }
  const record = value as Record<string, unknown>;
  if (record._hp || typeof record._t !== "number" || !Number.isFinite(record._t) ||
      record._t <= 0 || Date.now() - record._t < 3000) {
    return { kind: "spam_rejected" };
  }

  const parsed = submissionSchema.safeParse(value);
  if (!parsed.success) {
    return {
      kind: "validation_failure",
      fields: [...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? "body")))],
    };
  }
  const attribution = attributionSchema.safeParse(parsed.data.attribution);
  const input: ContactSubmission = {
    submissionId: parsed.data.submissionId,
    name: parsed.data.name,
    email: parsed.data.email,
    phone: parsed.data.phone,
    company: parsed.data.company,
    message: parsed.data.message,
    smsConsent: parsed.data.smsConsent,
    attribution: options?.analyticsConsent === true && attribution.success ? attribution.data : null,
  };

  try {
    const existing = await capture(input);
    if (existing) return existingResult(existing, input);
  } catch (error: unknown) {
    if (error instanceof DuplicateSubmission) {
      try {
        const existing = await withTx((conn) => findInquiry(conn, input.submissionId));
        if (existing) return existingResult(existing, input);
      } catch {
        console.error("[contact] Could not read an existing inquiry.");
        return { kind: "persistence_failure" };
      }
    }
    console.error("[contact] Inquiry persistence failed.");
    return { kind: "persistence_failure" };
  }

  const [email, ghl] = await Promise.all([
    deliver(input, "email", sendContactEmail),
    deliver(input, "ghl", sendContactToGhl),
  ]);
  return { kind: "captured", submissionId: input.submissionId, email, ghl };
}
