"use client";

import { useEffect } from "react";

const CLARITY_ID = "vrnr0vjw3i";
const SCRIPT_ID = "clarity-script";

type ClarityQueue = ((command: string, ...args: unknown[]) => void) & {
  q?: unknown[][];
};

export default function ClarityScript({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    if (!enabled || window.__rcsClarityStatus) return;

    window.__rcsClarityStatus = "loading";

    if (!window.clarity) {
      const queue: ClarityQueue = (...args) => {
        queue.q = queue.q || [];
        queue.q.push(args);
      };
      window.clarity = queue;
    }

    window.clarity("consentv2", {
      ad_Storage: "denied",
      analytics_Storage: "granted",
    });

    const script = document.createElement("script");
    script.id = SCRIPT_ID;
    script.async = true;
    script.src = `https://www.clarity.ms/tag/${CLARITY_ID}`;
    script.onload = () => {
      window.__rcsClarityStatus = "ready";
      window.__rcsReassertAnalyticsNavigationGuard?.();
    };
    script.onerror = () => {
      window.__rcsClarityStatus = "failed";
      console.error("Microsoft Clarity script failed to load.");
    };
    document.head.appendChild(script);
  }, [enabled]);

  return null;
}
