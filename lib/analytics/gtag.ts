"use client";

import { readPrefs } from "@/app/components/cookies/lib/consent";
import {
  analyticsPageLocation,
  isAnalyticsPageEligible,
  isSafeAnalyticsText,
} from "@/lib/analytics/eligibility";

const GA_ID = process.env.NEXT_PUBLIC_GA_ID;
const GTM_ID = process.env.NEXT_PUBLIC_GTM_ID;
const ALLOWED_EVENTS = new Set([
  "cta_click",
  "form_submit_attempt",
  "form_submit_success",
  "checkout_start",
]);

function analyticsIsEligible() {
  return (
    typeof window !== "undefined" &&
    window.__rcsAnalyticsActive === true &&
    readPrefs()?.analytics === true &&
    isAnalyticsPageEligible(new URL(window.location.href))
  );
}

function safeLocation(url: string) {
  try {
    const destination = new URL(url, window.location.href);
    return destination.origin !== window.location.origin ||
      !isAnalyticsPageEligible(destination)
      ? null
      : analyticsPageLocation(destination);
  } catch {
    return null;
  }
}

// Track pageviews
export const pageview = (url: string) => {
  if (!GA_ID || !analyticsIsEligible()) return;
  const page_location = safeLocation(url);
  if (!page_location || typeof window.gtag !== "function") return;

  window.gtag("config", GA_ID, {
    page_location,
  });
};

// Track custom events
export const event = ({
  action,
  category,
  label,
  value,
}: {
  action: string;
  category?: string;
  label?: string;
  value?: number;
}) => {
  if (
    !GA_ID ||
    !ALLOWED_EVENTS.has(action) ||
    !analyticsIsEligible() ||
    typeof window.gtag !== "function"
  ) {
    return;
  }

  window.gtag("event", action, {
    event_category:
      category && isSafeAnalyticsText(category) ? category : undefined,
    event_label: label && isSafeAnalyticsText(label) ? label : undefined,
    ...(typeof value === "number" && Number.isFinite(value) ? { value } : {}),
  });
};

// GTM functions
export const gtmPageview = (url: string) => {
  if (!GTM_ID || !analyticsIsEligible()) return;
  const page_location = safeLocation(url);
  if (!page_location) return;

  window.dataLayer?.push({
    event: "page_view",
    page_location,
  });
};

export const gtmEvent = (
  eventName: string,
  parameters: Record<string, unknown> = {},
) => {
  if (!GTM_ID || !ALLOWED_EVENTS.has(eventName) || !analyticsIsEligible()) {
    return;
  }

  const safeParameters: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(parameters)) {
    if (/email|name|phone|message|address|token|url|query|text/i.test(key)) {
      continue;
    }
    if (
      typeof value === "string" &&
      isSafeAnalyticsText(value)
    ) {
      safeParameters[key] = value;
    } else if (typeof value === "number" && Number.isFinite(value)) {
      safeParameters[key] = value;
    } else if (typeof value === "boolean") {
      safeParameters[key] = value;
    }
  }

  window.dataLayer?.push({
    event: eventName,
    ...safeParameters,
  });
};
