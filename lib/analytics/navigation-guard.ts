import {
  analyticsPageLocation,
  analyticsPageReferrer,
  isSensitiveAnalyticsUrl,
} from "@/lib/analytics/eligibility";

let isGuardInstalled = false;

function setNoReferrerPolicy() {
  let meta = document.querySelector<HTMLMetaElement>('meta[name="referrer"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "referrer";
    document.head.appendChild(meta);
  }
  meta.content = "no-referrer";
}

function updateAhrefsPageLocation(url: URL) {
  document
    .getElementById("ahrefs-analytics-script")
    ?.setAttribute("data-page-location", analyticsPageLocation(url));
}

function updateGooglePageContext(url: URL, referrer: URL) {
  window.gtag?.("set", {
    page_location: analyticsPageLocation(url),
    page_referrer: analyticsPageReferrer(referrer.href),
  });
}

function resolveDestination(href: string | URL | null | undefined) {
  if (href == null) return null;
  try {
    return new URL(href, window.location.href);
  } catch {
    return null;
  }
}

export function installAnalyticsNavigationGuard(
  stopInitializedProviders: () => void,
  onNavigate?: () => void,
) {
  if (isGuardInstalled) return () => {};

  let lastUrl = new URL(window.location.href);
  const basePushState = window.history.pushState;
  const baseReplaceState = window.history.replaceState;
  let wrappedPushState: History["pushState"] | null = null;
  let wrappedReplaceState: History["replaceState"] | null = null;

  const navigateWithDocument = (
    destination: URL,
    replace = false,
    sourceWasSensitive = false,
  ) => {
    if (
      sourceWasSensitive ||
      isSensitiveAnalyticsUrl(new URL(window.location.href))
    ) {
      setNoReferrerPolicy();
    }
    stopInitializedProviders();
    if (replace) {
      window.location.replace(destination.href);
    } else {
      window.location.assign(destination.href);
    }
  };

  const guardHistoryMethod = (
    original: History["pushState"] | History["replaceState"],
    replace: boolean,
  ) => {
    const guarded = function (
      this: History,
      ...args: Parameters<History["pushState"]>
    ) {
      const destination = resolveDestination(args[2]);
      const current = new URL(window.location.href);

      if (
        destination &&
        destination.href !== current.href &&
        (isSensitiveAnalyticsUrl(current) ||
          isSensitiveAnalyticsUrl(destination))
      ) {
        navigateWithDocument(
          destination,
          replace,
          isSensitiveAnalyticsUrl(current),
        );
        return;
      }

      if (destination) {
        updateAhrefsPageLocation(destination);
        updateGooglePageContext(destination, current);
      }
      const result = original.apply(this, args);
      if (destination) {
        lastUrl = destination;
        onNavigate?.();
      }
      return result;
    };
    return guarded as History["pushState"] | History["replaceState"];
  };

  const ensureHistoryWrappers = () => {
    if (window.history.pushState !== wrappedPushState) {
      wrappedPushState = guardHistoryMethod(window.history.pushState, false) as History["pushState"];
      window.history.pushState = wrappedPushState;
    }
    if (window.history.replaceState !== wrappedReplaceState) {
      wrappedReplaceState = guardHistoryMethod(
        window.history.replaceState,
        true,
      ) as History["replaceState"];
      window.history.replaceState = wrappedReplaceState;
    }
  };

  const onClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const anchor = target.closest<HTMLAnchorElement>("a[href]");
    if (!anchor) return;

    const destination = resolveDestination(anchor.href);
    if (!destination) return;

    const current = new URL(window.location.href);
    const sourceIsSensitive = isSensitiveAnalyticsUrl(current);

    if (["mailto:", "tel:", "sms:"].includes(destination.protocol)) {
      if (sourceIsSensitive) {
        event.preventDefault();
        event.stopImmediatePropagation();
        navigateWithDocument(destination, false, true);
      } else {
        event.stopImmediatePropagation();
      }
      return;
    }

    if (
      destination.protocol !== "http:" &&
      destination.protocol !== "https:"
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }

    if (!sourceIsSensitive && !isSensitiveAnalyticsUrl(destination)) {
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();

    if (anchor.target && anchor.target !== "_self") {
      if (sourceIsSensitive) {
        setNoReferrerPolicy();
        stopInitializedProviders();
      }
      window.open(destination.href, anchor.target, "noopener,noreferrer");
      return;
    }

    navigateWithDocument(destination, false, sourceIsSensitive);
  };

  const onPopState = (event: PopStateEvent) => {
    const destination = new URL(window.location.href);
    if (
      !isSensitiveAnalyticsUrl(lastUrl) &&
      !isSensitiveAnalyticsUrl(destination)
    ) {
      updateAhrefsPageLocation(destination);
      updateGooglePageContext(destination, lastUrl);
      lastUrl = destination;
      onNavigate?.();
      return;
    }

    event.stopImmediatePropagation();
    navigateWithDocument(
      destination,
      true,
      isSensitiveAnalyticsUrl(lastUrl),
    );
  };

  isGuardInstalled = true;
  window.__rcsReassertAnalyticsNavigationGuard = ensureHistoryWrappers;
  ensureHistoryWrappers();
  window.addEventListener("click", onClick, true);
  window.addEventListener("popstate", onPopState, true);

  return () => {
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("popstate", onPopState, true);
    if (window.history.pushState === wrappedPushState) {
      window.history.pushState = basePushState;
    }
    if (window.history.replaceState === wrappedReplaceState) {
      window.history.replaceState = baseReplaceState;
    }
    if (window.__rcsReassertAnalyticsNavigationGuard === ensureHistoryWrappers) {
      delete window.__rcsReassertAnalyticsNavigationGuard;
    }
    isGuardInstalled = false;
  };
}
