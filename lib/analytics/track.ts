// /lib/analytics/track.ts
"use client";

import { readPrefs } from "@/app/components/cookies/lib/consent";
import {
  isAnalyticsPageEligible,
  isSafeAnalyticsText,
  isSensitiveAnalyticsUrl,
} from "@/lib/analytics/eligibility";

type TrackParams = Record<string, unknown>;

function safeString(value: unknown) {
  return typeof value === "string" && isSafeAnalyticsText(value)
    ? value
    : undefined;
}

function safeEventParams(eventName: string, params: TrackParams) {
  if (eventName === "generate_lead") {
    return { lead_source: "contact_form", lead_type: "business_inquiry", form_id: "contact" };
  }
  const result: Record<string, string | number> = {};
  const stringKeysByEvent: Record<string, string[]> = {
    cta_click: ["cta_id", "label", "location"],
    form_submit_attempt: ["form_id", "location"],
    form_submit_success: ["form_id", "location"],
    checkout_start: ["product_id", "currency"],
  };
  const allowedKeys = stringKeysByEvent[eventName];
  if (!allowedKeys) return null;

  for (const key of allowedKeys) {
    const value = safeString(params[key]);
    if (value !== undefined) result[key] = value;
  }

  if (eventName === "cta_click" && typeof params.href === "string") {
    if (params.href === "#") {
      result.href = "#";
    } else {
      try {
        const destination = new URL(params.href, window.location.href);
        if (
          !isSensitiveAnalyticsUrl(destination) &&
          destination.origin === window.location.origin
        ) {
          result.href = destination.pathname;
        }
      } catch {
        return null;
      }
    }
  }

  if (eventName === "checkout_start" && typeof params.value === "number") {
    if (Number.isFinite(params.value)) result.value = params.value;
  }

  return result;
}

export function track(eventName: string, params: TrackParams = {}) {
  if (typeof window === "undefined") return;
  if (window.__rcsAnalyticsActive !== true) return;
  if (readPrefs()?.analytics !== true) return;
  if (!isAnalyticsPageEligible(new URL(window.location.href))) return;
  if (typeof window.gtag !== "function") return;

  const eventParams = safeEventParams(eventName, params);
  if (!eventParams) return;

  window.gtag("event", eventName, eventName === "generate_lead" ? eventParams : {
    page_path: window.location.pathname,
    ...(isSafeAnalyticsText(document.title) ? { page_title: document.title } : {}),
    ...eventParams,
  });
}