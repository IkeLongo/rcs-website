const APPROVED_ORIGINS = new Set([
  "https://rivercitycreatives.com",
  "https://www.rivercitycreatives.com",
]);

const RESTRICTED_PATHS = [
  /^\/(?:admin|dashboard)(?:\/|$)/i,
  /^\/gym\/[^/]+\/admin(?:\/|$)/i,
  /^\/reports\/(?:seo|newsletter)(?:\/|$)/i,
  /^\/api\/(?:seo|newsletter)\/report\.pdf$/i,
  /^\/(?:login|signup)(?:\/|$)/i,
  /^\/test-analytics(?:\/|$)/i,
];

const SAFE_RATING_PATHS = new Set(["/review", "/review/feedback"]);
const UTM_PARAMETERS = new Set([
  "utm_campaign",
  "utm_content",
  "utm_creative_format",
  "utm_id",
  "utm_marketing_tactic",
  "utm_medium",
  "utm_source",
  "utm_source_platform",
  "utm_term",
]);
const CLICK_ID_PARAMETERS = new Set([
  "dclid",
  "epik",
  "fbclid",
  "gbraid",
  "gclid",
  "li_fat_id",
  "msclkid",
  "sccid",
  "ttclid",
  "twclid",
  "wbraid",
  "yclid",
]);
const NUMERIC_CAMPAIGN_PARAMETERS = new Set([
  "gad_campaignid",
  "gad_source",
]);
const SENSITIVE_QUERY_KEYS = new Set([
  "address",
  "comment",
  "contact",
  "email",
  "emailaddress",
  "feedback",
  "firstname",
  "fullname",
  "lastname",
  "mail",
  "message",
  "mobile",
  "name",
  "phone",
  "phonenumber",
  "postalcode",
  "q",
  "query",
  "search",
  "street",
  "tel",
  "url",
  "website",
  "zip",
]);
const PRIVATE_QUERY_KEYS = new Set([
  "accesskey",
  "accesstoken",
  "apikey",
  "auth",
  "authorization",
  "authtoken",
  "code",
  "key",
  "password",
  "privatekey",
  "refreshtoken",
  "reporttoken",
  "secret",
  "session",
  "sessionid",
  "signature",
  "state",
  "token",
]);
const PII_LIKE_VALUE =
  /(?:[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})|(?:https?:\/\/)|(?:\+?[\d().\s-]{7,}\d)/i;
const TOKEN_LIKE_VALUE = /(?:[a-f0-9]{32,}|[a-z0-9_-]{48,})/i;
const CLICK_ID_VALUE = /^[a-z0-9._~-]{8,200}$/i;

function decodePathname(pathname: string) {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

function normalizeQueryKey(key: string) {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isPrivateQueryKey(key: string) {
  const normalized = normalizeQueryKey(key);
  return (
    PRIVATE_QUERY_KEYS.has(normalized) ||
    normalized.endsWith("token") ||
    normalized.endsWith("secret") ||
    normalized.endsWith("password") ||
    normalized.endsWith("session") ||
    normalized.endsWith("signature") ||
    normalized.endsWith("key") ||
    normalized.endsWith("auth") ||
    normalized.endsWith("apikey") ||
    normalized.endsWith("accesskey")
  );
}

function isSensitiveQueryKey(key: string) {
  const normalized = normalizeQueryKey(key);
  return (
    SENSITIVE_QUERY_KEYS.has(normalized) ||
    [
      "email",
      "phone",
      "mobile",
      "firstname",
      "lastname",
      "fullname",
      "name",
      "address",
      "street",
      "postalcode",
      "message",
      "comment",
      "feedback",
      "url",
      "website",
      "domain",
    ].some((suffix) => normalized.endsWith(suffix)) ||
    normalized.includes("search") ||
    normalized.includes("query")
  );
}

function isSafeRatingParameter(url: URL) {
  if (!SAFE_RATING_PATHS.has(url.pathname)) return false;

  const ratings = url.searchParams.getAll("rating");
  return ratings.length === 1 && /^[1-5]$/.test(ratings[0]);
}

function isSafeClickId(key: string, value: string) {
  return (
    CLICK_ID_PARAMETERS.has(key) &&
    CLICK_ID_VALUE.test(value) &&
    !/^\d{8,}$/.test(value) &&
    !PII_LIKE_VALUE.test(value)
  );
}

function isSafeCampaignParameter(key: string, value: string, url: URL) {
  if (UTM_PARAMETERS.has(key)) return isSafeAnalyticsText(value);
  if (CLICK_ID_PARAMETERS.has(key)) return isSafeClickId(key, value);
  if (NUMERIC_CAMPAIGN_PARAMETERS.has(key)) return /^\d{1,20}$/.test(value);
  return key === "rating" && isSafeRatingParameter(url);
}

function hasSensitivePathSegment(pathname: string) {
  const decodedPath = decodePathname(pathname);
  return (
    /(?:^|\/)[^/]*@[^/]*(?:\/|$)/.test(decodedPath) ||
    TOKEN_LIKE_VALUE.test(decodedPath) ||
    PII_LIKE_VALUE.test(decodedPath)
  );
}

function hasSensitiveFragment(url: URL) {
  let decodedHash = url.hash;
  try {
    decodedHash = decodeURIComponent(url.hash);
  } catch {
    // Malformed encoded fragments are still excluded by the raw-value check.
  }

  return (
    TOKEN_LIKE_VALUE.test(decodedHash) ||
    PII_LIKE_VALUE.test(decodedHash)
  );
}

function hasPrivateAccessTokenQuery(url: URL) {
  let hasPrivateValue = false;

  url.searchParams.forEach((value, rawKey) => {
    const key = normalizeQueryKey(rawKey);
    if (isPrivateQueryKey(key)) {
      hasPrivateValue = true;
      return;
    }

    const scanUrlParameter =
      url.pathname.replace(/\/+$/, "") === "/free-seo-scan" &&
      key === "url";
    if (
      !scanUrlParameter &&
      !CLICK_ID_PARAMETERS.has(key) &&
      !NUMERIC_CAMPAIGN_PARAMETERS.has(key) &&
      TOKEN_LIKE_VALUE.test(value)
    ) {
      hasPrivateValue = true;
    }
  });

  return hasPrivateValue;
}

function safeAnalyticsSearch(url: URL) {
  const counts = new Map<string, number>();
  url.searchParams.forEach((_value, rawKey) => {
    const key = rawKey.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });

  const safeParams = new URLSearchParams();
  url.searchParams.forEach((value, rawKey) => {
    const key = rawKey.toLowerCase();
    if (
      counts.get(key) !== 1 ||
      !isSafeCampaignParameter(key, value, url)
    ) {
      return;
    }

    safeParams.set(key, value);
  });

  return safeParams.toString();
}

export function isSafeAnalyticsText(value: string, maxLength = 120) {
  return (
    value.length <= maxLength &&
    !PII_LIKE_VALUE.test(value) &&
    !TOKEN_LIKE_VALUE.test(value)
  );
}

export function hasUnsafeAnalyticsQuery(url: URL) {
  if (url.searchParams.size === 0) return false;
  if (url.searchParams.has("rating") && !isSafeRatingParameter(url)) {
    return true;
  }

  let unsafe = false;
  const counts = new Map<string, number>();
  url.searchParams.forEach((_value, rawKey) => {
    const key = rawKey.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });

  url.searchParams.forEach((value, rawKey) => {
    const key = rawKey.toLowerCase();
    if (counts.get(key) !== 1) {
      unsafe = true;
      return;
    }

    if (
      UTM_PARAMETERS.has(key) ||
      CLICK_ID_PARAMETERS.has(key) ||
      NUMERIC_CAMPAIGN_PARAMETERS.has(key)
    ) {
      if (!isSafeCampaignParameter(key, value, url)) unsafe = true;
      return;
    }

    if (key === "rating") {
      if (!isSafeRatingParameter(url)) unsafe = true;
      return;
    }

    if (
      isPrivateQueryKey(key) ||
      isSensitiveQueryKey(key) ||
      !isSafeAnalyticsText(value)
    ) {
      unsafe = true;
    }
  });

  return unsafe;
}

export function isRestrictedAnalyticsPath(pathname: string) {
  return RESTRICTED_PATHS.some((pattern) =>
    pattern.test(decodePathname(pathname)),
  );
}

export function isSensitiveAnalyticsUrl(url: URL) {
  const decodedPath = decodePathname(url.pathname);

  return (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    Boolean(url.username || url.password) ||
    isRestrictedAnalyticsPath(decodedPath) ||
    hasUnsafeAnalyticsQuery(url) ||
    hasSensitivePathSegment(decodedPath) ||
    hasSensitiveFragment(url)
  );
}

export function isAnalyticsPageEligible(url: URL) {
  return (
    APPROVED_ORIGINS.has(url.origin.toLowerCase()) &&
    !url.username &&
    !url.password &&
    !isRestrictedAnalyticsPath(url.pathname) &&
    !hasSensitivePathSegment(url.pathname) &&
    !hasSensitiveFragment(url) &&
    !hasPrivateAccessTokenQuery(url)
  );
}

export function isClarityPageEligible(url: URL) {
  return (
    isAnalyticsPageEligible(url) &&
    !hasUnsafeAnalyticsQuery(url)
  );
}

export function isAnalyticsReferrerSafe(referrer: string) {
  if (!referrer) return true;

  try {
    const url = new URL(referrer);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password &&
      !PII_LIKE_VALUE.test(url.hostname) &&
      !TOKEN_LIKE_VALUE.test(url.hostname) &&
      !isRestrictedAnalyticsPath(url.pathname) &&
      !hasSensitivePathSegment(url.pathname) &&
      !hasPrivateAccessTokenQuery(url) &&
      !hasUnsafeAnalyticsQuery(url)
    );
  } catch {
    return false;
  }
}

export function analyticsPageLocation(url: URL) {
  const search = safeAnalyticsSearch(url);
  return `${url.origin}${url.pathname}${search ? `?${search}` : ""}`;
}

export function analyticsPageReferrer(referrer: string) {
  if (!referrer) return "";

  try {
    const url = new URL(referrer);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username ||
      url.password ||
      PII_LIKE_VALUE.test(url.hostname) ||
      TOKEN_LIKE_VALUE.test(url.hostname)
    ) {
      return "";
    }

    const pathname =
      isRestrictedAnalyticsPath(url.pathname) ||
      hasSensitivePathSegment(url.pathname)
        ? "/"
        : url.pathname;
    const search = safeAnalyticsSearch(url);
    const sanitized = `${url.origin}${pathname}${search ? `?${search}` : ""}`;
    return sanitized.length <= 420 ? sanitized : url.origin;
  } catch {
    return "";
  }
}
