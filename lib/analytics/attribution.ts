"use client";

import { readPrefs } from "@/app/components/cookies/lib/consent";
import { attributionConfig } from "@/lib/analytics/attribution-config";
import {
  analyticsPageLocation,
  isAnalyticsPageEligible,
  isAnalyticsReferrerSafe,
  isSafeAnalyticsText,
} from "@/lib/analytics/eligibility";

const STORAGE_KEY = "rcs_attribution";

type Source = (typeof attributionConfig.sources)[number];
type Medium = (typeof attributionConfig.mediums)[number];
type Campaign = (typeof attributionConfig.campaigns)[number];
type Content = (typeof attributionConfig.contents)[number];
type LandingPage = (typeof attributionConfig.landingPages)[number];
type ReferringDomain = (typeof attributionConfig.referringDomains)[number] | "other";

export type MarketingAttribution = {
  utm_source: Source | null;
  utm_medium: Medium | null;
  utm_campaign: Campaign | null;
  utm_content: Content | null;
  landing_page: LandingPage;
  referring_domain: ReferringDomain | null;
  captured_at: string;
};

function isAllowed<T extends string>(
  values: readonly T[],
  value: unknown,
): value is T {
  return typeof value === "string" && values.some((item) => item === value);
}

function isValidAttribution(value: unknown, currentUrl: URL): value is MarketingAttribution {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const keys = [
    "utm_source", "utm_medium", "utm_campaign", "utm_content",
    "landing_page", "referring_domain", "captured_at",
  ];
  if (
    Object.keys(record).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(record, key)) ||
    !(record.utm_source === null || isAllowed(attributionConfig.sources, record.utm_source)) ||
    !(record.utm_medium === null || isAllowed(attributionConfig.mediums, record.utm_medium)) ||
    !(record.utm_campaign === null || isAllowed(attributionConfig.campaigns, record.utm_campaign)) ||
    !(record.utm_content === null || isAllowed(attributionConfig.contents, record.utm_content)) ||
    !isAllowed(attributionConfig.landingPages, record.landing_page) ||
    !(record.referring_domain === null ||
      record.referring_domain === "other" ||
      isAllowed(attributionConfig.referringDomains, record.referring_domain)) ||
    typeof record.captured_at !== "string"
  ) {
    return false;
  }

  const textValues = [
    record.utm_source, record.utm_medium, record.utm_campaign, record.utm_content,
  ];
  if (!textValues.every(
    (item) => item === null || (typeof item === "string" && isSafeAnalyticsText(item)),
  )) {
    return false;
  }

  let landingUrl: URL;
  try {
    landingUrl = new URL(record.landing_page, currentUrl.origin);
  } catch {
    return false;
  }
  if (
    landingUrl.origin !== currentUrl.origin ||
    landingUrl.pathname !== record.landing_page ||
    landingUrl.search ||
    landingUrl.hash ||
    !isAnalyticsPageEligible(landingUrl)
  ) {
    return false;
  }
  if (record.referring_domain && record.referring_domain !== "other") {
    try {
      const referrer = new URL(`https://${record.referring_domain}/`);
      if (
        referrer.hostname !== record.referring_domain ||
        !isAnalyticsReferrerSafe(referrer.href)
      ) {
        return false;
      }
    } catch {
      return false;
    }
  }

  const timestamp = new Date(record.captured_at);
  return !Number.isNaN(timestamp.getTime()) &&
    timestamp.toISOString() === record.captured_at;
}

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function clearAttribution(): void {
  try {
    getStorage()?.removeItem(STORAGE_KEY);
  } catch {
    // Storage can be blocked by the browser.
  }
}

export function getAttribution(): MarketingAttribution | null {
  if (typeof window === "undefined") return null;
  if (readPrefs()?.analytics !== true) {
    clearAttribution();
    return null;
  }
  const currentUrl = new URL(window.location.href);
  if (!isAnalyticsPageEligible(currentUrl)) return null;

  const storage = getStorage();
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;

  try {
    const value: unknown = JSON.parse(raw);
    if (isValidAttribution(value, currentUrl)) return value;
  } catch {
    // Invalid storage is discarded below.
  }
  clearAttribution();
  return null;
}

function referringDomain(referrer: string, currentUrl: URL): ReferringDomain | null {
  if (!referrer) return null;
  let url: URL;
  try {
    url = new URL(referrer);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (
    url.origin === currentUrl.origin ||
    isAnalyticsPageEligible(new URL("/", url.origin))
  ) {
    return null;
  }
  if (!isAnalyticsReferrerSafe(referrer)) return "other";

  return attributionConfig.referringDomains.find(
    (domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`),
  ) ?? "other";
}

export function captureAttribution(): void {
  if (typeof window === "undefined") return;
  if (readPrefs()?.analytics !== true) {
    clearAttribution();
    return;
  }
  const currentUrl = new URL(window.location.href);
  if (!isAnalyticsPageEligible(currentUrl) || getAttribution()) return;
  if (!isAllowed(attributionConfig.landingPages, currentUrl.pathname)) return;

  const params = new URL(analyticsPageLocation(currentUrl)).searchParams;
  const source = params.get("utm_source")?.trim().toLowerCase();
  const medium = params.get("utm_medium")?.trim().toLowerCase();
  const campaign = params.get("utm_campaign")?.trim().toLowerCase();
  const content = params.get("utm_content")?.trim().toLowerCase();
  const attribution: MarketingAttribution = {
    utm_source: source ? (isAllowed(attributionConfig.sources, source) ? source : "other") : null,
    utm_medium: medium ? (isAllowed(attributionConfig.mediums, medium) ? medium : "other") : null,
    utm_campaign: isAllowed(attributionConfig.campaigns, campaign) ? campaign : null,
    utm_content: isAllowed(attributionConfig.contents, content) ? content : null,
    landing_page: currentUrl.pathname,
    referring_domain: referringDomain(document.referrer, currentUrl),
    captured_at: new Date().toISOString(),
  };

  if (!isValidAttribution(attribution, currentUrl)) return;
  try {
    getStorage()?.setItem(STORAGE_KEY, JSON.stringify(attribution));
  } catch {
    // Storage can be blocked or full.
  }
}
