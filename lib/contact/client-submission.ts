"use client";

import { getAttribution, type MarketingAttribution } from "@/lib/analytics/attribution";
import { trackContactLead } from "@/lib/analytics/events";

export type ContactFormFields = {
  name: string;
  email: string;
  phone: string;
  company: string;
  message: string;
  smsConsent: boolean;
  _hp: string;
  _t: number;
};

type ContactDetails = Pick<ContactFormFields, "name" | "email" | "phone" | "company" | "message" | "smsConsent">;
type Attempt = ContactDetails & {
  submissionId: string;
  _hp: string;
  _t: number;
  attribution: MarketingAttribution | null;
};

export type ContactClientResult =
  | "captured" | "existing" | "received" | "invalid"
  | "conflict" | "refresh_required" | "ambiguous" | "edited" | "busy";

function normalize(fields: ContactFormFields): ContactDetails {
  return {
    name: fields.name.trim(),
    email: fields.email.trim().toLowerCase(),
    phone: fields.phone.replace(/\D/g, ""),
    company: fields.company.trim(),
    message: fields.message.replace(/\r\n?/g, "\n"),
    smsConsent: fields.smsConsent,
  };
}

export function createContactSubmissionManager() {
  let pending: Attempt | null = null;
  let inFlight = false;

  return {
    async submit(fields: ContactFormFields): Promise<ContactClientResult> {
      if (inFlight) return "busy";
      const details = normalize(fields);
      if (pending && JSON.stringify(normalize(pending)) !== JSON.stringify(details)) return "edited";
      inFlight = true;
      try {
        const attribution = getAttribution();
        if (!pending) {
          pending = {
            ...details,
            submissionId: crypto.randomUUID(),
            _hp: fields._hp,
            _t: fields._t,
            attribution,
          };
        } else if (pending.attribution &&
                   JSON.stringify(pending.attribution) !== JSON.stringify(attribution)) {
          pending.attribution = null;
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 30000);
        let res: Response;
        try {
          res = await fetch("/api/contact", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(pending),
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timeout);
        }

        const body: unknown = await res.json();
        if (!body || typeof body !== "object" || Array.isArray(body)) return "ambiguous";
        if (res.ok && "success" in body && body.success === true && "status" in body) {
          if (body.status === "captured") {
            pending = null;
            try {
              trackContactLead();
            } catch {
              console.error("[contact] Lead analytics could not be recorded.");
            }
            return "captured";
          }
          if (body.status === "existing" || body.status === "received") {
            pending = null;
            return body.status;
          }
        }
        if ("code" in body) {
          if ((res.status === 400 || res.status === 413) &&
              (body.code === "INVALID_REQUEST" || body.code === "VALIDATION_FAILED" ||
               body.code === "REQUEST_TOO_LARGE")) {
            pending = null;
            return "invalid";
          }
          if (res.status === 409 && body.code === "SUBMISSION_CONFLICT") return "conflict";
          if (res.status === 409 && body.code === "CLIENT_REFRESH_REQUIRED") return "refresh_required";
        }
        return "ambiguous";
      } catch {
        return "ambiguous";
      } finally {
        inFlight = false;
      }
    },
  };
}
