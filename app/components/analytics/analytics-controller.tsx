"use client";

import { useEffect, useState } from "react";
import AnalyticsGA4 from "@/app/components/analytics/analytics-ga4";
import AhrefsAnalytics from "@/app/components/analytics/ahrefs-analytics";
import ClarityScript from "@/app/components/analytics/microsoft-clarity";
import {
  analyticsPageLocation,
  analyticsPageReferrer,
  isAnalyticsPageEligible,
  isAnalyticsReferrerSafe,
  isClarityPageEligible,
  isSafeAnalyticsText,
} from "@/lib/analytics/eligibility";
import { installAnalyticsNavigationGuard } from "@/lib/analytics/navigation-guard";
import { captureAttribution, clearAttribution } from "@/lib/analytics/attribution";
import { readPrefs } from "@/app/components/cookies/lib/consent";

type ProviderState = {
  ga4: boolean;
  clarity: boolean;
  ahrefs: boolean;
};

const DISABLED_PROVIDERS: ProviderState = {
  ga4: false,
  clarity: false,
  ahrefs: false,
};

export default function AnalyticsController() {
  const [providers, setProviders] = useState(DISABLED_PROVIDERS);
  const [pageLocation, setPageLocation] = useState("");
  const [pageReferrer, setPageReferrer] = useState("");
  const [pageTitle, setPageTitle] = useState("");

  useEffect(() => {
    let providersMayBeInitialized = false;

    const stopProviders = () => {
      window.__rcsAnalyticsActive = false;
      window.gtag?.("consent", "update", {
        analytics_storage: "denied",
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
      });
      window.clarity?.("consentv2", {
        ad_Storage: "denied",
        analytics_Storage: "denied",
      });

      const ahrefsScript = document.getElementById(
        "ahrefs-analytics-script",
      );
      ahrefsScript?.setAttribute("data-no-pageview-auto", "");
      ahrefsScript?.setAttribute("data-no-link-click", "");
      ahrefsScript?.setAttribute("data-no-form-submit", "");
    };

    const refresh = () => {
      const currentUrl = new URL(window.location.href);
      const analyticsGranted = readPrefs()?.analytics === true;
      if (analyticsGranted) captureAttribution();
      else clearAttribution();
      const permitted =
        analyticsGranted && isAnalyticsPageEligible(currentUrl);

      if (!permitted) {
        window.__rcsAnalyticsActive = false;
        setProviders(DISABLED_PROVIDERS);
        return;
      }

      providersMayBeInitialized = true;
      window.__rcsAnalyticsActive = true;
      setPageLocation(analyticsPageLocation(currentUrl));
      setPageReferrer(analyticsPageReferrer(document.referrer));
      const titleIsSafe = isSafeAnalyticsText(document.title);
      setPageTitle(titleIsSafe ? document.title : "Page");
      const referrerIsSafe = isAnalyticsReferrerSafe(document.referrer);
      setProviders({
        ga4: true,
        clarity:
          titleIsSafe &&
          referrerIsSafe &&
          isClarityPageEligible(currentUrl),
        ahrefs: referrerIsSafe,
      });
    };

    const handleConsentUpdate = (event: Event) => {
      const detail = (event as CustomEvent<{ analytics?: boolean }>).detail;
      const analyticsGranted =
        typeof detail?.analytics === "boolean"
          ? detail.analytics
          : readPrefs()?.analytics === true;

      if (!analyticsGranted) {
        clearAttribution();
        if (providersMayBeInitialized) {
          stopProviders();
          window.location.reload();
          return;
        }

        window.__rcsAnalyticsActive = false;
        setProviders(DISABLED_PROVIDERS);
        return;
      }

      refresh();
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;

      const currentUrl = new URL(window.location.href);
      if (readPrefs()?.analytics !== true) clearAttribution();
      const permitted =
        readPrefs()?.analytics === true && isAnalyticsPageEligible(currentUrl);
      if (!permitted && providersMayBeInitialized) {
        stopProviders();
        window.location.reload();
        return;
      }
      refresh();
    };

    const checkStoredConsent = () => {
      if (
        document.visibilityState !== "visible" ||
        readPrefs()?.analytics === true
      ) {
        return;
      }

      clearAttribution();
      if (!providersMayBeInitialized) return;
      stopProviders();
      window.location.reload();
    };

    const removeNavigationGuard = installAnalyticsNavigationGuard(
      () => {
        if (providersMayBeInitialized) stopProviders();
      },
      captureAttribution,
    );

    window.addEventListener("cookie_consent_update", handleConsentUpdate);
    window.addEventListener("pageshow", handlePageShow);
    window.addEventListener("focus", checkStoredConsent);
    document.addEventListener("visibilitychange", checkStoredConsent);
    refresh();

    return () => {
      window.removeEventListener("cookie_consent_update", handleConsentUpdate);
      window.removeEventListener("pageshow", handlePageShow);
      window.removeEventListener("focus", checkStoredConsent);
      document.removeEventListener("visibilitychange", checkStoredConsent);
      removeNavigationGuard();
      window.__rcsAnalyticsActive = false;
    };
  }, []);

  return (
    <>
      <AnalyticsGA4
        enabled={providers.ga4}
        pageLocation={pageLocation}
        pageReferrer={pageReferrer}
        pageTitle={pageTitle}
      />
      <ClarityScript enabled={providers.clarity} />
      <AhrefsAnalytics
        enabled={providers.ahrefs}
        pageLocation={pageLocation}
      />
    </>
  );
}
