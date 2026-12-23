export const attributionConfig = {
  sources: [
    "google", "bing", "facebook", "instagram", "linkedin", "youtube",
    "chatgpt", "newsletter", "direct", "other",
  ],
  mediums: [
    "organic", "cpc", "ppc", "paid_search", "paid_social", "social",
    "email", "referral", "none", "other", "test",
  ],
  campaigns: ["tracking_validation", "seo_privacy_test"],
  contents: ["ad_a", "ad_b"],
  landingPages: [
    "/", "/booking", "/contact", "/privacy", "/terms", "/pricing",
    "/service-areas", "/services", "/free-seo-scan", "/learn", "/team",
    "/newsletter", "/review", "/review/feedback", "/review/thank-you",
    "/web-design-boerne-tx", "/web-design-leon-springs-tx",
  ],
  referringDomains: [
    "google.com", "bing.com", "facebook.com", "instagram.com",
    "linkedin.com", "youtube.com", "chatgpt.com",
  ],
} as const;
