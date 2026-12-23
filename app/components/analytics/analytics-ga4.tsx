"use client";

import { useEffect } from "react";

const GA_ID = process.env.NEXT_PUBLIC_GA_ID;
const SCRIPT_ID = "google-analytics-script";

export default function AnalyticsGA4({
  enabled,
  pageLocation,
  pageReferrer,
  pageTitle,
}: {
  enabled: boolean;
  pageLocation: string;
  pageReferrer: string;
  pageTitle: string;
}) {
  useEffect(() => {
    if (!enabled || !GA_ID || window.__rcsGa4Status) return;

    window.__rcsGa4Status = "loading";
    window.dataLayer = window.dataLayer || [];
    window.gtag =
      window.gtag ||
      function gtag(_command: string, ..._args: unknown[]) {
        window.dataLayer?.push(arguments);
      };

    window.gtag("consent", "default", {
      analytics_storage: "granted",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
    });
    window.gtag("js", new Date());

    const initialize = () => {
      if (window.__rcsGa4Status !== "loading") return;

      window.__rcsReassertAnalyticsNavigationGuard?.();
      window.gtag?.("config", GA_ID, {
        anonymize_ip: true,
        allow_google_signals: false,
        send_page_view: true,
        page_location: pageLocation,
        page_referrer: pageReferrer,
        page_title: pageTitle,
      });
      window.__rcsGa4Status = "ready";
    };

    const script = document.createElement("script");
    script.id = SCRIPT_ID;
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
    script.onload = initialize;
    script.onerror = () => {
      window.__rcsGa4Status = "failed";
      console.error("GA4 script failed to load.");
    };
    document.head.appendChild(script);
  }, [enabled, pageLocation, pageReferrer, pageTitle]);

  return null;
}
