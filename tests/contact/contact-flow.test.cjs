const assert = require("node:assert/strict");
const { NextRequest } = require("next/server");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");

function loader(overrides = {}, globals = {}) {
  const modules = new Map();
  function load(name) {
    if (Object.hasOwn(overrides, name)) return overrides[name];
    if (!name.startsWith("@/")) return require(name);
    if (modules.has(name)) return modules.get(name);
    const base = path.join(root, name.slice(2));
    const filename = fs.existsSync(`${base}.ts`) ? `${base}.ts` : `${base}.tsx`;
    const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017,
        jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
      },
    }).outputText;
    const exports = {};
    modules.set(name, exports);
    vm.runInNewContext(source, {
      exports, require: load, URL, URLSearchParams, TextDecoder, Buffer, Response,
      AbortController, setTimeout, clearTimeout, console,
      process: { env: {}, stderr: { write() {} } }, ...globals,
    }, { filename });
    return exports;
  }
  return load;
}

function request(body, { cookie, headers = {}, raw = false } = {}) {
  const allHeaders = { "content-type": "application/json", ...headers };
  if (cookie !== undefined) allHeaders.cookie = `cookiePreferences=${encodeURIComponent(cookie)}`;
  return new NextRequest("https://rivercitycreatives.com/api/contact", {
    method: "POST", headers: allHeaders, body: raw ? body : JSON.stringify(body),
  });
}

function apiSetup() {
  const state = { result: { kind: "captured", submissionId: "private" }, calls: [], throw: false };
  const load = loader({
    "server-only": {},
    "js-cookie": { get: () => undefined },
    "@/lib/contact/submission": {
      async submitContactInquiry(body, options) {
        state.calls.push({ body, options });
        if (state.throw) throw new Error("private provider or database details");
        return state.result;
      },
    },
  });
  return {
    state,
    post: load("@/app/api/contact/route").POST,
    legacy: load("@/app/api/contact/lead/route").POST,
  };
}

test("API maps internal results without exposing identifiers or delivery details", async () => {
  const env = apiSetup();
  for (const [kind, status, expected] of [
    ["captured", 201, { success: true, status: "captured" }],
    ["existing", 200, { success: true, status: "existing" }],
    ["spam_rejected", 200, { success: true, status: "received" }],
    ["validation_failure", 400, { success: false, code: "VALIDATION_FAILED" }],
    ["submission_conflict", 409, { success: false, code: "SUBMISSION_CONFLICT" }],
    ["persistence_failure", 503, { success: false, code: "PERSISTENCE_FAILED" }],
  ]) {
    env.state.result = { kind, submissionId: "private-id", email: { status: "failed" }, fields: ["private"] };
    const res = await env.post(request({ submissionId: "some-id" }));
    assert.equal(res.status, status);
    assert.deepEqual(await res.json(), expected);
    assert.equal(res.headers.get("cache-control"), "no-store");
  }
  env.state.throw = true;
  const failed = await env.post(request({ submissionId: "some-id" }));
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { success: false, code: "PERSISTENCE_FAILED" });
});

test("API uses the analytics cookie, independently of SMS consent", async () => {
  const env = apiSetup();
  const granted = JSON.stringify({ preferences: true, analytics: true });
  const denied = JSON.stringify({ preferences: true, analytics: false });
  await env.post(request({ submissionId: "a", smsConsent: false }, { cookie: granted }));
  await env.post(request({ submissionId: "b", smsConsent: true }, { cookie: denied }));
  await env.post(request({ submissionId: "c", smsConsent: true }, { cookie: "malformed" }));
  await env.post(request({ submissionId: "d", smsConsent: true }));
  assert.deepEqual(env.state.calls.map((call) => call.options.analyticsConsent), [true, false, false, false]);
});

test("legacy endpoints explicitly require refresh without invoking the backend", async () => {
  const env = apiSetup();
  const first = await env.post(request({ name: "Old client" }));
  const second = await env.legacy();
  for (const res of [first, second]) {
    assert.equal(res.status, 409);
    const body = await res.json();
    assert.equal(body.code, "CLIENT_REFRESH_REQUIRED");
    assert.match(body.message, /refresh/i);
  }
  assert.equal(env.state.calls.length, 0);
});

test("API bounds streamed bodies and rejects invalid JSON and encodings", async () => {
  const env = apiSetup();
  const oversized = await env.post(request("x".repeat(32769), { raw: true }));
  assert.equal(oversized.status, 413);
  const declared = await env.post(request("{}", { raw: true, headers: { "content-length": "32769" } }));
  assert.equal(declared.status, 413);
  assert.equal((await env.post(request("{", { raw: true }))).status, 400);
  assert.equal((await env.post(request(Buffer.from([0xff]), { raw: true }))).status, 400);
  assert.equal((await env.post(request("[]", { raw: true }))).status, 400);
  assert.equal((await env.post(request("{}", { raw: true, headers: { "content-type": "text/plain" } }))).status, 400);
  assert.equal((await env.post(request("{}", { raw: true, headers: { "content-encoding": "gzip" } }))).status, 400);
  assert.equal(env.state.calls.length, 0);
});

function clientSetup() {
  const state = {
    consent: true, active: true, attribution: {
      utm_source: "google", utm_medium: "cpc", utm_campaign: "tracking_validation",
      utm_content: "ad_a", landing_page: "/contact", referring_domain: "google.com",
      captured_at: "2026-01-02T03:04:05.123Z",
    },
    requests: [], events: [], nextId: 0, send: null,
  };
  const window = {
    __rcsAnalyticsActive: true,
    location: { href: "https://rivercitycreatives.com/contact", pathname: "/contact" },
    gtag(...args) { state.events.push(args); },
  };
  const load = loader({
    "@/app/components/cookies/lib/consent": { readPrefs: () => ({ analytics: state.consent }) },
    "@/lib/analytics/attribution": { getAttribution: () => state.consent ? state.attribution : null },
  }, {
    window, document: { title: "Contact" },
    crypto: { randomUUID: () => `550e8400-e29b-41d4-a716-${String(++state.nextId).padStart(12, "0")}` },
    fetch: async (_url, options) => {
      state.requests.push(JSON.parse(options.body));
      return state.send();
    },
  });
  return { state, window, manager: load("@/lib/contact/client-submission").createContactSubmissionManager(), load };
}

function fields(overrides = {}) {
  return {
    name: " Jane ", email: "Jane@Example.com ", phone: "(210) 555-0101",
    company: " Example Co ", message: " Message\r\ntext ", smsConsent: false,
    _hp: "", _t: 1000, ...overrides,
  };
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("client tracks only a new capture with the fixed GA4 parameters", async () => {
  const env = clientSetup();
  env.state.send = () => jsonResponse(201, { success: true, status: "captured" });
  assert.equal(await env.manager.submit(fields()), "captured");
  assert.equal(env.state.requests[0].name, "Jane");
  assert.equal(env.state.requests[0].email, "jane@example.com");
  assert.equal(env.state.requests[0].phone, "2105550101");
  assert.equal(env.state.requests[0].message, " Message\ntext ");
  assert.deepEqual(JSON.parse(JSON.stringify(env.state.events)), [[
    "event", "generate_lead", { lead_source: "contact_form", lead_type: "business_inquiry", form_id: "contact" },
  ]]);
  assert.equal(await env.manager.submit(fields()), "captured");
  assert.notEqual(env.state.requests[0].submissionId, env.state.requests[1].submissionId);
});

test("in-flight guard blocks double submission and ambiguous retry retains UUID and payload", async () => {
  const env = clientSetup();
  let reject;
  env.state.send = () => new Promise((_resolve, fail) => { reject = fail; });
  const first = env.manager.submit(fields());
  assert.equal(await env.manager.submit(fields()), "busy");
  reject(new Error("network lost"));
  assert.equal(await first, "ambiguous");
  assert.equal(await env.manager.submit(fields({ message: "Edited" })), "edited");
  assert.equal(env.state.requests.length, 1);
  env.state.send = () => jsonResponse(200, { success: true, status: "existing" });
  assert.equal(await env.manager.submit(fields({ phone: "2105550101" })), "existing");
  assert.deepEqual(env.state.requests[1], env.state.requests[0]);
  assert.equal(env.state.events.length, 0);
});

test("consent withdrawal omits attribution on retry and suppresses conversion tracking", async () => {
  const env = clientSetup();
  env.state.send = () => { throw new Error("network lost"); };
  assert.equal(await env.manager.submit(fields()), "ambiguous");
  env.state.consent = false;
  env.state.send = () => jsonResponse(201, { success: true, status: "captured" });
  assert.equal(await env.manager.submit(fields()), "captured");
  assert.equal(env.state.requests[1].attribution, null);
  assert.equal(env.state.requests[0].submissionId, env.state.requests[1].submissionId);
  assert.equal(env.state.events.length, 0);
});

test("client never tracks duplicate, spam, validation, conflict, or persistence outcomes", async () => {
  for (const [status, payload, expected] of [
    [200, { success: true, status: "existing" }, "existing"],
    [200, { success: true, status: "received" }, "received"],
    [400, { success: false, code: "VALIDATION_FAILED" }, "invalid"],
    [409, { success: false, code: "SUBMISSION_CONFLICT" }, "conflict"],
    [503, { success: false, code: "PERSISTENCE_FAILED" }, "ambiguous"],
  ]) {
    const env = clientSetup();
    env.state.send = () => jsonResponse(status, payload);
    assert.equal(await env.manager.submit(fields()), expected);
    assert.equal(env.state.events.length, 0);
  }
});

test("conflicts keep the original attempt and do not silently send edits", async () => {
  const env = clientSetup();
  env.state.send = () => jsonResponse(409, { success: false, code: "SUBMISSION_CONFLICT" });
  assert.equal(await env.manager.submit(fields()), "conflict");
  assert.equal(await env.manager.submit(fields({ name: "Different" })), "edited");
  assert.equal(await env.manager.submit(fields()), "conflict");
  assert.deepEqual(env.state.requests[0], env.state.requests[1]);
  assert.equal(env.state.events.length, 0);
});

test("lead tracking respects consent, page eligibility and active analytics", () => {
  const env = clientSetup();
  const events = env.load("@/lib/analytics/events");
  const track = env.load("@/lib/analytics/track");
  env.state.consent = false;
  events.trackContactLead();
  env.state.consent = true;
  env.window.__rcsAnalyticsActive = false;
  events.trackContactLead();
  env.window.__rcsAnalyticsActive = true;
  env.window.location.href = "http://localhost:3000/contact";
  events.trackContactLead();
  env.window.location.href = "https://rivercitycreatives.com/admin";
  events.trackContactLead();
  assert.equal(env.state.events.length, 0);
  env.window.location.href = "https://rivercitycreatives.com/contact";
  track.track("generate_lead", { email: "private@example.com", message: "private", submission_id: "private" });
  assert.deepEqual(JSON.parse(JSON.stringify(env.state.events[0])), [
    "event", "generate_lead", { lead_source: "contact_form", lead_type: "business_inquiry", form_id: "contact" },
  ]);
});

test("form disables inputs during a request and enforces the character limit", async () => {
  const slots = [];
  let cursor = 0;
  let clock = 100000;
  let resolve;
  let calls = 0;
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], (value) => { slots[index] = value; }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useEffect(effect) {
      const index = cursor++;
      if (!(index in slots)) { slots[index] = true; effect(); }
    },
    useId() { return "test-id"; },
  };
  const load = loader({
    react: { __esModule: true, default: react, ...react },
    "@tabler/icons-react": { IconMailFilled: () => null },
    "motion/react": { motion: { div: "div" } },
    "canvas-confetti": { __esModule: true, default: () => {} },
    "@/lib/utils": { cn: () => "" },
    "@/lib/contact/client-submission": {
      createContactSubmissionManager: () => ({
        submit: () => { calls++; return new Promise((done) => { resolve = done; }); },
      }),
    },
  }, { Date: { now: () => clock } });
  const component = load("@/app/components/layouts/contact/contact-ui").ContactFormGridWithDetails;
  const render = () => { cursor = 0; return component(); };
  function find(node, predicate) {
    if (!node || typeof node !== "object") return null;
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = find(child, predicate);
        if (found) return found;
      }
      return null;
    }
    if (predicate(node)) return node;
    return find(node.props?.children, predicate);
  }
  const byId = (tree, id) => find(tree, (node) => node.props?.id === id);
  let tree = render();
  for (const [id, value] of Object.entries({
    name: "Jane", email: "jane@example.com", phone: "2105550101",
    company: "Example", message: "Hello",
  })) byId(tree, id).props.onChange({ target: { value } });
  tree = render();
  byId(tree, "message").props.onChange({ target: { value: "😀".repeat(5000) } });
  tree = render();
  assert.equal(Array.from(byId(tree, "message").props.value).length, 5000);
  byId(tree, "message").props.onChange({ target: { value: "😀".repeat(5001) } });
  tree = render();
  assert.equal(Array.from(byId(tree, "message").props.value).length, 5000);
  clock += 5000;
  const form = find(tree, (node) => node.type === "form");
  const event = { preventDefault() {}, stopPropagation() {} };
  const first = form.props.onSubmit(event);
  await form.props.onSubmit(event);
  assert.equal(calls, 1);
  tree = render();
  assert.equal(byId(tree, "message").props.disabled, true);
  assert.equal(find(tree, (node) => node.type === "button" && node.props.type === "submit").props.disabled, true);
  resolve("ambiguous");
  await first;
  tree = render();
  assert.equal(byId(tree, "message").props.disabled, false);
  assert.equal(Array.from(byId(tree, "message").props.value).length, 5000);
});
