declare module '*.css';

interface Window {
  dataLayer?: unknown[];
  gtag?: (command: string, ...args: unknown[]) => void;
  clarity?: (command: string, ...args: unknown[]) => void;
  __rcsAnalyticsActive?: boolean;
  __rcsReassertAnalyticsNavigationGuard?: () => void;
  __rcsGa4Status?: "loading" | "ready" | "failed";
  __rcsClarityStatus?: "loading" | "ready" | "failed";
  __rcsAhrefsStatus?: "loading" | "ready" | "failed";
}