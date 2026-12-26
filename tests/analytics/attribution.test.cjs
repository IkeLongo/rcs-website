const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const key = "rcs_attribution";

function setup({ href = "https://rivercitycreatives.com/", referrer = "", consent = true, server = false } = {}) {
  const values = new Map();
  const windowListeners = new Map();
  const documentListeners = new Map();
  const state = { consent, reloaded: false, blocked: false };
  const storage = {
    getItem(name) {
      if (state.blocked) throw new Error("blocked");
      return values.get(name) ?? null;
    },
    setItem(name, value) {
      if (state.blocked) throw new Error("blocked");
      values.set(name, value);
    },
    removeItem(name) {
      if (state.blocked) throw new Error("blocked");
      values.delete(name);
    },
  };
  const document = {
    referrer,
    title: "Test page",
    visibilityState: "visible",
    getElementById: () => null,
    addEventListener: (name, handler) => documentListeners.set(name, handler),
    removeEventListener: (name) => documentListeners.delete(name),
  };
  const window = {
    sessionStorage: storage,
    location: {
      href,
      reload: () => { state.reloaded = true; },
      assign: (url) => { window.location.href = url; },
      replace: (url) => { window.location.href = url; },
    },
    addEventListener: (name, handler) => windowListeners.set(name, handler),
    removeEventListener: (name) => windowListeners.delete(name),
  };
  window.history = {
    pushState(_state, _unused, url) {
      if (url != null) window.location.href = new URL(url, window.location.href).href;
    },
    replaceState(_state, _unused, url) {
      if (url != null) window.location.href = new URL(url, window.location.href).href;
    },
  };

  const modules = new Map();
  function load(name) {
    if (name === "@/app/components/cookies/lib/consent") {
      return { readPrefs: () => ({ analytics: state.consent }) };
    }
    if (name === "react") {
      return {
        useEffect: (effect) => effect(),
        useState: (initial) => [initial, () => {}],
      };
    }
    if (name === "react/jsx-runtime") return { jsx: () => null, jsxs: () => null, Fragment: null };
    if (name.startsWith("@/app/components/analytics/") && !name.endsWith("analytics-controller")) {
      return { __esModule: true, default: () => null };
    }
    if (!name.startsWith("@/")) return require(name);
    if (modules.has(name)) return modules.get(name);

    const base = path.join(root, name.slice(2));
    const filename = fs.existsSync(`${base}.ts`) ? `${base}.ts` : `${base}.tsx`;
    const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    const exports = {};
    modules.set(name, exports);
    vm.runInNewContext(source, {
      exports, require: load, window: server ? undefined : window, document, URL, URLSearchParams, Date,
    }, { filename });
    return exports;
  }

  return {
    state, values, window, document, windowListeners, documentListeners, load,
    reloadModules: () => modules.clear(),
  };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test("local rehearsal origins do not capture analytics attribution", () => {
  for (const host of ["localhost", "127.0.0.1"]) {
    const env = setup({ href: `http://${host}:3000/contact?utm_source=google&utm_medium=cpc` });
    const attribution = env.load("@/lib/analytics/attribution");
    attribution.captureAttribution();
    assert.equal(attribution.getAttribution(), null);
    assert.equal(env.values.has(key), false);
  }
});

test("captures approved campaign values and preserves first touch across navigation and refresh", () => {
  const env = setup({
    href: "https://rivercitycreatives.com/contact?utm_source=Google&utm_medium=cpc&utm_campaign=tracking_validation&utm_content=ad_a&utm_term=private+search&email=private%40example.com",
    referrer: "https://www.google.com/",
  });
  const attribution = env.load("@/lib/analytics/attribution");
  attribution.captureAttribution();
  const first = plain(attribution.getAttribution());
  assert.equal(first.utm_source, "google");
  assert.equal(first.utm_medium, "cpc");
  assert.equal(first.utm_campaign, "tracking_validation");
  assert.equal(first.utm_content, "ad_a");
  assert.equal(first.landing_page, "/contact");
  assert.equal(first.referring_domain, "google.com");
  assert.match(first.captured_at, /^\d{4}-\d\d-\d\dT/);
  assert.equal("utm_term" in first, false);
  assert.doesNotMatch(env.values.get(key), /private|example\.com/);

  env.window.location.href = "https://rivercitycreatives.com/services?utm_source=bing";
  env.document.referrer = "https://rivercitycreatives.com/contact";
  attribution.captureAttribution();
  assert.deepEqual(plain(attribution.getAttribution()), first);
  env.reloadModules();
  const afterRefresh = env.load("@/lib/analytics/attribution");
  afterRefresh.captureAttribution();
  assert.deepEqual(plain(afterRefresh.getAttribution()), first);
});

test("distinguishes direct visits, approved referrers, and unknown referrals", () => {
  for (const [referrer, expected] of [
    ["", null],
    ["https://www.rivercitycreatives.com/contact", null],
    ["https://m.linkedin.com/", "linkedin.com"],
    ["https://google.com.evil.example/", "other"],
    ["https://www.google.com/?email=person%40example.com", "other"],
  ]) {
    const env = setup({ referrer });
    const attribution = env.load("@/lib/analytics/attribution");
    attribution.captureAttribution();
    assert.equal(attribution.getAttribution().referring_domain, expected);
  }
});

test("classifies unknown source and medium but never stores rejected values or search terms", () => {
  const env = setup({
    href: "https://rivercitycreatives.com/?utm_source=unknown_source&utm_medium=unknown_medium&utm_campaign=private_campaign&utm_content=private_content&utm_term=private_term&unrelated=private_value",
  });
  const attribution = env.load("@/lib/analytics/attribution");
  attribution.captureAttribution();
  const result = attribution.getAttribution();
  assert.equal(result.utm_source, "other");
  assert.equal(result.utm_medium, "other");
  assert.equal(result.utm_campaign, null);
  assert.equal(result.utm_content, null);
  assert.doesNotMatch(env.values.get(key), /unknown_|private_/);
});

test("filters sensitive and duplicated parameters and skips sensitive or unapproved landing pages", () => {
  const env = setup({
    href: "https://rivercitycreatives.com/?utm_source=person%40example.com&utm_medium=cpc&utm_medium=email&utm_campaign=seo_privacy_test&token=secret",
  });
  const attribution = env.load("@/lib/analytics/attribution");
  attribution.captureAttribution();
  assert.equal(attribution.getAttribution(), null);
  env.window.location.href = "https://rivercitycreatives.com/?utm_source=person%40example.com&utm_medium=cpc&utm_medium=email&utm_campaign=seo_privacy_test";
  attribution.captureAttribution();
  const result = attribution.getAttribution();
  assert.equal(result.utm_source, null);
  assert.equal(result.utm_medium, null);
  assert.equal(result.utm_campaign, "seo_privacy_test");
  assert.doesNotMatch(env.values.get(key), /person|example\.com/);

  const dynamic = setup({ href: "https://rivercitycreatives.com/learn/person-name" });
  dynamic.load("@/lib/analytics/attribution").captureAttribution();
  assert.equal(dynamic.values.has(key), false);
});

test("rejects capture without consent and clears attribution when consent is withdrawn", () => {
  const env = setup({ consent: false });
  const attribution = env.load("@/lib/analytics/attribution");
  attribution.captureAttribution();
  assert.equal(env.values.has(key), false);
  env.state.consent = true;
  attribution.captureAttribution();
  assert.ok(attribution.getAttribution());
  env.state.consent = false;
  assert.equal(attribution.getAttribution(), null);
  assert.equal(env.values.has(key), false);
});

test("controller clears stored attribution on the consent-withdrawal event", () => {
  const env = setup();
  env.load("@/app/components/analytics/analytics-controller").default();
  assert.ok(env.values.has(key));
  env.state.consent = false;
  env.windowListeners.get("cookie_consent_update")({ detail: { analytics: false } });
  assert.equal(env.values.has(key), false);
  assert.equal(env.state.reloaded, true);
});

test("controller clears stale attribution on focus when consent was revoked elsewhere", () => {
  const env = setup();
  env.load("@/app/components/analytics/analytics-controller").default();
  assert.ok(env.values.has(key));
  env.state.consent = false;
  env.windowListeners.get("focus")();
  assert.equal(env.values.has(key), false);
  assert.equal(env.state.reloaded, true);
});

test("controller captures the first approved landing after internal navigation", () => {
  const env = setup({ href: "https://rivercitycreatives.com/learn/dynamic-slug" });
  env.load("@/app/components/analytics/analytics-controller").default();
  assert.equal(env.values.has(key), false);
  env.window.history.pushState({}, "", "/contact?utm_source=bing");
  const result = env.load("@/lib/analytics/attribution").getAttribution();
  assert.equal(result.landing_page, "/contact");
  assert.equal(result.utm_source, "bing");
});

test("discards malformed or unsafe stored data and handles unavailable storage", () => {
  const env = setup();
  const attribution = env.load("@/lib/analytics/attribution");
  env.values.set(key, "{bad json");
  assert.equal(attribution.getAttribution(), null);
  assert.equal(env.values.has(key), false);
  attribution.captureAttribution();
  const unsafe = JSON.parse(env.values.get(key));
  unsafe.utm_campaign = "person@example.com";
  env.values.set(key, JSON.stringify(unsafe));
  assert.equal(attribution.getAttribution(), null);
  assert.equal(env.values.has(key), false);
  attribution.captureAttribution();
  const extra = JSON.parse(env.values.get(key));
  extra.email = "person@example.com";
  env.values.set(key, JSON.stringify(extra));
  assert.equal(attribution.getAttribution(), null);
  assert.equal(env.values.has(key), false);
  env.state.blocked = true;
  assert.doesNotThrow(() => attribution.captureAttribution());
  assert.equal(attribution.getAttribution(), null);
  assert.doesNotThrow(() => attribution.clearAttribution());
  Object.defineProperty(env.window, "sessionStorage", {
    get() { throw new Error("blocked"); },
  });
  assert.doesNotThrow(() => attribution.captureAttribution());
});

test("reapplies sensitive-value checks even if an unsafe value is added to the allowlist", () => {
  const env = setup();
  const attribution = env.load("@/lib/analytics/attribution");
  attribution.captureAttribution();
  const stored = JSON.parse(env.values.get(key));
  env.load("@/lib/analytics/attribution-config").attributionConfig.campaigns.push("person@example.com");
  stored.utm_campaign = "person@example.com";
  env.values.set(key, JSON.stringify(stored));
  assert.equal(attribution.getAttribution(), null);
  assert.equal(env.values.has(key), false);
});

test("does nothing during server-side execution", () => {
  const env = setup({ server: true });
  const attribution = env.load("@/lib/analytics/attribution");
  assert.doesNotThrow(() => attribution.captureAttribution());
  assert.equal(attribution.getAttribution(), null);
  assert.doesNotThrow(() => attribution.clearAttribution());
});
