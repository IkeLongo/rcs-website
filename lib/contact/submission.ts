import "server-only";

import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { z } from "zod";
import { attributionConfig } from "@/lib/analytics/attribution-config";
import { isAnalyticsPageEligible, isAnalyticsReferrerSafe, isSafeAnalyticsText } from "@/lib/analytics/eligibility";
import { getContactDatabase } from "@/lib/contact/database";
import { sendContactEmail, sendContactToGhl, type DeliveryOutcome } from "@/lib/contact/delivery";
import { logContactError } from "@/lib/contact/log";
import { MAX_CONTACT_MESSAGE_CHARACTERS } from "@/lib/contact/constants";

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
      Array.from(value).length <= MAX_CONTACT_MESSAGE_CHARACTERS),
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

async function findInquiry(conn: PoolConnection, submissionId: string): Promise<InquiryRow | null> {
  const [rows] = await conn.execute<InquiryRow[]>(
    `SELECT name, email, phone, company, message, sms_consent, email_status, ghl_status
       FROM contact_inquiries WHERE submission_id = ?`,
    [submissionId],
  );
  return rows[0] ?? null;
}

function equivalent(row: InquiryRow, input: ContactSubmission): boolean {
  return row.name === input.name && row.email === input.email &&
    row.phone === input.phone && row.company === input.company &&
    row.message === input.message && Number(row.sms_consent) === Number(input.smsConsent);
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

type ContactDatabase = ReturnType<typeof getContactDatabase>;

async function capture(input: ContactSubmission, db: ContactDatabase): Promise<InquiryRow | null> {
  return db.withTx(async (conn) => {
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
  db: ContactDatabase,
  channel: "email" | "ghl",
  send: (submission: ContactSubmission) => Promise<DeliveryOutcome>,
): Promise<DeliveryResult> {
  // The column names are selected internally, never from request data.
  const status = channel === "email" ? "email_status" : "ghl_status";
  const attemptedAt = channel === "email" ? "email_last_attempt_at" : "ghl_last_attempt_at";
  try {
    const updated = await db.execute(
      `UPDATE contact_inquiries SET ${status} = 'processing', ${attemptedAt} = UTC_TIMESTAMP(3)
       WHERE submission_id = ? AND ${status} = 'pending'`,
      [input.submissionId],
    );
    if (updated.affectedRows !== 1) throw new Error("Delivery was not claimed");
  } catch {
    logContactError(`Could not record ${channel} delivery attempt.`);
    return { status: "unknown", trackingError: true };
  }

  let outcome: DeliveryOutcome;
  try {
    outcome = await send(input);
  } catch {
    logContactError(`${channel} delivery outcome is unknown.`);
    outcome = "unknown";
  }
  try {
    const updated = await db.execute(
      `UPDATE contact_inquiries SET ${status} = ?
       WHERE submission_id = ? AND ${status} = 'processing'`,
      [outcome, input.submissionId],
    );
    if (updated.affectedRows !== 1) throw new Error("Delivery outcome was not recorded");
    return { status: outcome };
  } catch {
    logContactError(`Could not record ${channel} delivery outcome.`);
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

  let db: ContactDatabase | undefined;
  try {
    db = getContactDatabase();
    if (db.rehearsalTestEmail) {
      const fields: string[] = [];
      if (input.email !== db.rehearsalTestEmail) fields.push("email");
      if (input.smsConsent) fields.push("smsConsent");
      if (fields.length) return { kind: "validation_failure", fields };
    }
    const existing = await capture(input, db);
    if (existing) return existingResult(existing, input);
  } catch (error: unknown) {
    if (error instanceof DuplicateSubmission && db) {
      try {
        const existing = await db.withTx((conn) => findInquiry(conn, input.submissionId));
        if (existing) return existingResult(existing, input);
      } catch {
        logContactError("Could not read an existing inquiry.");
        return { kind: "persistence_failure" };
      }
    }
    logContactError("Inquiry persistence or database connection failed.");
    return { kind: "persistence_failure" };
  }

  const simulatedDelivery = async (): Promise<DeliveryOutcome> => "accepted";
  const testEmail = db.rehearsalTestEmail;
  const simulated = db.rehearsal && !testEmail;
  if (db.rehearsal) {
    console.info(`[contact] Rehearsal mode: email and GHL delivery ${simulated ? "simulated" : "enabled"}.`);
  }
  const [email, ghl] = await Promise.all([
    deliver(input, db, "email", simulated ? simulatedDelivery
      : testEmail ? (submission) => sendContactEmail(submission, { recipient: testEmail }) : sendContactEmail),
    deliver(input, db, "ghl", simulated ? simulatedDelivery : sendContactToGhl),
  ]);
  return { kind: "captured", submissionId: input.submissionId, email, ghl };
}
