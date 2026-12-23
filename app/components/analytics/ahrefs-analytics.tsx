"use client";

import { useEffect } from "react";

const AHREFS_DATA_KEY = "YvtVvAh3G5ErmXjBQTesMQ";
const SCRIPT_ID = "ahrefs-analytics-script";

export default function AhrefsAnalytics({
  enabled,
  pageLocation,
}: {
  enabled: boolean;
  pageLocation: string;
}) {
  useEffect(() => {
    if (!enabled || window.__rcsAhrefsStatus) return;

    window.__rcsAhrefsStatus = "loading";

    const script = document.createElement("script");
    script.id = SCRIPT_ID;
    script.async = true;
    script.src = "https://analytics.ahrefs.com/analytics.js";
    script.setAttribute("data-key", AHREFS_DATA_KEY);
    script.setAttribute("data-page-location", pageLocation);
    script.setAttribute("data-no-link-click", "");
    script.setAttribute("data-no-form-submit", "");
    script.onload = () => {
      window.__rcsAhrefsStatus = "ready";
      window.__rcsReassertAnalyticsNavigationGuard?.();
    };
    script.onerror = () => {
      window.__rcsAhrefsStatus = "failed";
      console.error("Ahrefs Analytics script failed to load.");
    };
    document.head.appendChild(script);
  }, [enabled, pageLocation]);

  return null;
}
