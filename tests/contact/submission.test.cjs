const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const root = path.resolve(__dirname, "../..");
const id = "550e8400-e29b-41d4-a716-446655440000";

function load(entry, overrides, globals = {}) {
  const modules = new Map();
  function requireModule(name) {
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
      exports, require: requireModule, URL, Date, Buffer, AbortSignal,
      console: { error() {}, info() {} }, ...globals,
      process: { env: {}, stderr: { write() {} }, ...globals.process },
    }, { filename });
    return exports;
  }
  return requireModule(entry);
}

function form(overrides = {}) {
  return {
    submissionId: id,
    name: "  Jane Doe  ",
    email: "Jane@Example.com ",
    phone: "(210) 555-0101",
    company: " Example Co ",
    message: " Hello\r\nworld ",
    smsConsent: true,
    _hp: "",
    _t: Date.now() - 5000,
    ...overrides,
  };
}

function attribution(overrides = {}) {
  return {
    utm_source: "google",
    utm_medium: "cpc",
    utm_campaign: "tracking_validation",
    utm_content: "ad_a",
    landing_page: "/contact",
    referring_domain: "google.com",
    captured_at: "2026-01-02T03:04:05.123Z",
    ...overrides,
  };
}

function createDb({ race = false } = {}) {
  const state = {
    contacts: new Map(), inquiries: new Map(), calls: [], nextId: 1,
    commits: 0, rollbacks: 0, failInsert: false, failCommit: false,
    failTracking: null, reads: 0, reservations: new Map(),
  };
  let releaseReads;
  const bothRead = new Promise((resolve) => { releaseReads = resolve; });

  async function withTx(callback) {
    const tx = { contact: null, inquiry: null, release: null };
    const conn = {
      async execute(sql, params) {
        state.calls.push({ sql, params });
        if (sql.includes("FROM contact_inquiries WHERE submission_id")) {
          if (race && ++state.reads <= 2) {
            if (state.reads === 2) releaseReads();
            await bothRead;
          }
          return [[state.inquiries.get(params[0])].filter(Boolean)];
        }
        if (sql.includes("INSERT INTO contacts")) {
          const [name, email, phone, company] = params;
          const prior = state.contacts.get(email);
          tx.contact = prior
            ? { ...prior, name: name || prior.name, phone: phone || prior.phone, company: company || prior.company }
            : { id: state.nextId++, name, email, phone, company, source: "", status: "new", created_at: "original" };
          return [{ insertId: tx.contact.id }];
        }
        if (sql.includes("INSERT INTO contact_inquiries")) {
          if (state.failInsert) throw new Error("insert failed");
          const submissionId = params[1];
          while (state.reservations.has(submissionId)) await state.reservations.get(submissionId);
          if (state.inquiries.has(submissionId)) throw Object.assign(new Error("duplicate"), { code: "ER_DUP_ENTRY" });
          let release;
          state.reservations.set(submissionId, new Promise((resolve) => { release = resolve; }));
          tx.release = () => { state.reservations.delete(submissionId); release(); };
          tx.inquiry = {
            contact_id: params[0], submission_id: submissionId,
            name: params[2], email: params[3], phone: params[4], company: params[5],
            message: params[6], sms_consent: params[7], sms_consent_version: params[9],
            utm_source: params[10], utm_medium: params[11], utm_campaign: params[12],
            utm_content: params[13], landing_page: params[14], referring_domain: params[15],
            attribution_captured_at: params[16], email_status: "pending", ghl_status: "pending",
          };
          return [{ insertId: 1 }];
        }
        throw new Error(`Unexpected transaction query: ${sql}`);
      },
    };
    try {
      const result = await callback(conn);
      if (state.failCommit) throw new Error("commit failed");
      if (tx.contact) state.contacts.set(tx.contact.email, tx.contact);
      if (tx.inquiry) state.inquiries.set(tx.inquiry.submission_id, tx.inquiry);
      state.commits++;
      return result;
    } catch (error) {
      state.rollbacks++;
      throw error;
    } finally {
      if (tx.release) tx.release();
    }
  }

  const ovhPool = {
    async execute(sql, params) {
      state.calls.push({ sql, params });
      const channel = sql.includes("email_status") ? "email" : "ghl";
      const claim = /SET (email|ghl)_status = 'processing'/.test(sql);
      if (state.failTracking === `${channel}:${claim ? "claim" : "result"}`) throw new Error("tracking failed");
      const row = state.inquiries.get(params[claim ? 0 : 1]);
      const key = `${channel}_status`;
      if (!row || row[key] !== (claim ? "pending" : "processing")) return [{ affectedRows: 0 }];
      row[key] = claim ? "processing" : params[0];
      return [{ affectedRows: 1 }];
    },
  };
  return { state, withTx, ovhPool };
}

function setup(options = {}) {
  const db = createDb(options);
  const deliveries = [];
  const errors = [];
  const outcomes = { email: "accepted", ghl: "accepted" };
  const module = load("@/lib/contact/submission", {
    "server-only": {},
    "@/lib/contact/database": {
      getContactDatabase: () => {
        if (options.databaseFailure) throw new Error("invalid rehearsal configuration");
        return {
          rehearsal: options.rehearsal === true,
          rehearsalTestEmail: options.rehearsalTestEmail ?? null,
          withTx: db.withTx,
          async execute(sql, params) {
            const [result] = await db.ovhPool.execute(sql, params);
            return result;
          },
        };
      },
    },
    "@/lib/contact/delivery": {
      async sendContactEmail(input, deliveryOptions) {
        assert.ok(db.state.inquiries.has(input.submissionId), "email must run after commit");
        deliveries.push("email");
        if (outcomes.email instanceof Error) throw outcomes.email;
        if (options.sendContactEmail) return options.sendContactEmail(input, deliveryOptions);
        return outcomes.email;
      },
      async sendContactToGhl(input) {
        assert.ok(db.state.inquiries.has(input.submissionId), "GHL must run after commit");
        deliveries.push("ghl");
        if (outcomes.ghl instanceof Error) throw outcomes.ghl;
        if (options.sendContactToGhl) return options.sendContactToGhl(input);
        return outcomes.ghl;
      },
    },
  }, { process: { stderr: { write: (message) => errors.push(message) } } });
  return { ...db, deliveries, errors, outcomes, submit: module.submitContactInquiry };
}

test("captures a complete inquiry after commit and preserves returning contact metadata", async () => {
  const env = setup();
  env.state.contacts.set("jane@example.com", {
    id: 8, email: "jane@example.com", name: "Old", phone: "old",
    company: "Old company", source: "existing", status: "qualified", created_at: "old time",
  });
  const result = await env.submit(form({ attribution: attribution() }), { analyticsConsent: true });
  assert.equal(result.kind, "captured");
  assert.equal(result.email.status, "accepted");
  assert.equal(result.ghl.status, "accepted");
  const contact = env.state.contacts.get("jane@example.com");
  assert.equal(contact.source, "existing");
  assert.equal(contact.status, "qualified");
  assert.equal(contact.created_at, "old time");
  assert.equal(contact.name, "Jane Doe");
  const inquiry = env.state.inquiries.get(id);
  assert.equal(inquiry.contact_id, 8);
  assert.equal(inquiry.phone, "2105550101");
  assert.equal(inquiry.message, " Hello\nworld ");
  assert.equal(inquiry.sms_consent, 1);
  assert.equal(inquiry.sms_consent_version, "contact-form-v1");
  assert.equal(inquiry.attribution_captured_at, "2026-01-02 03:04:05.123");
  assert.deepEqual(env.deliveries.sort(), ["email", "ghl"]);
  const upsert = env.state.calls.find((call) => call.sql.includes("INSERT INTO contacts")).sql;
  assert.match(upsert, /IF\(VALUES\(phone\) <> '', VALUES\(phone\), phone\)/);
  assert.doesNotMatch(upsert, /source\s*=|status\s*=|created_at\s*=/);
  const insert = env.state.calls.find((call) => call.sql.includes("INSERT INTO contact_inquiries")).sql;
  assert.match(insert, /IF\(\? = 1, UTC_TIMESTAMP\(3\), NULL\)/);
  assert.equal(env.state.calls.filter((call) => call.sql.includes("last_attempt_at = UTC_TIMESTAMP(3)")).length, 2);
});

test("equivalent retries return existing status without a contact update or redelivery", async () => {
  const env = setup();
  await env.submit(form({ attribution: attribution() }), { analyticsConsent: true });
  const before = env.state.calls.length;
  const result = await env.submit(form({
    name: "Jane Doe", email: "jane@example.com", phone: "2105550101",
    company: "Example Co", message: " Hello\nworld ", attribution: attribution(),
  }), { analyticsConsent: true });
  assert.equal(result.kind, "existing");
  assert.equal(result.email.status, "accepted");
  assert.equal(env.deliveries.length, 2);
  assert.equal(env.state.inquiries.size, 1);
  assert.equal(env.state.calls.slice(before).some((call) => call.sql.includes("INSERT INTO")), false);
});

test("reusing a submission ID with changed inquiry details returns conflict", async () => {
  const env = setup();
  await env.submit(form({ attribution: attribution() }), { analyticsConsent: true });
  assert.equal((await env.submit(form({ message: "Different", attribution: attribution() }), { analyticsConsent: true })).kind, "submission_conflict");
  assert.equal((await env.submit(form({ attribution: attribution({ utm_source: "bing" }) }), { analyticsConsent: true })).kind, "existing");
  assert.equal((await env.submit(form({ smsConsent: false, attribution: attribution() }), { analyticsConsent: true })).kind, "submission_conflict");
  assert.equal(env.state.inquiries.get(id).utm_source, "google");
  assert.equal(env.deliveries.length, 2);
});

test("concurrent identical submissions recover from the unique-key race", async () => {
  const env = setup({ race: true });
  const results = await Promise.all([env.submit(form()), env.submit(form())]);
  assert.deepEqual(results.map((result) => result.kind).sort(), ["captured", "existing"]);
  assert.equal(env.state.inquiries.size, 1);
  assert.equal(env.state.contacts.size, 1);
  assert.equal(env.state.rollbacks, 1);
  assert.equal(env.deliveries.length, 2);
});

test("concurrent conflicting submissions roll back the losing contact", async () => {
  const env = setup({ race: true });
  const results = await Promise.all([
    env.submit(form()),
    env.submit(form({ email: "other@example.com" })),
  ]);
  assert.deepEqual(results.map((result) => result.kind).sort(), ["captured", "submission_conflict"]);
  assert.equal(env.state.inquiries.size, 1);
  assert.equal(env.state.contacts.size, 1);
  assert.equal(env.state.rollbacks, 1);
  assert.equal(env.deliveries.length, 2);
});

test("insert or commit failure rolls back capture and skips integrations", async () => {
  for (const failure of ["failInsert", "failCommit"]) {
    const env = setup();
    env.state[failure] = true;
    assert.equal((await env.submit(form())).kind, "persistence_failure");
    assert.equal(env.state.contacts.size, 0);
    assert.equal(env.state.inquiries.size, 0);
    assert.equal(env.state.rollbacks, 1);
    assert.equal(env.deliveries.length, 0);
  }
});

test("rejects malformed, oversized, and missing required fields before persistence", async () => {
  const env = setup();
  const cases = [
    { submissionId: "not-a-uuid" }, { name: " " }, { name: "a".repeat(101) },
    { email: "invalid" }, { email: `${"a".repeat(90)}@example.com` },
    { phone: "123-letters-4567890" }, { phone: "123456789" }, { phone: "++2105550101" },
    { company: "" }, { company: "x".repeat(101) }, { name: "\ud800" }, { message: " " },
    { message: "\ud800" },
    { message: "é".repeat(5001) }, { smsConsent: "false" }, { unexpected: "value" },
  ];
  for (const input of cases) assert.equal((await env.submit(form(input))).kind, "validation_failure");
  assert.equal(env.state.calls.length, 0);
  assert.equal(env.deliveries.length, 0);
});

test("accepts the 5000-character boundary and preserves message whitespace", async () => {
  const env = setup();
  const message = "😀".repeat(5000);
  const result = await env.submit(form({ name: "😀".repeat(100), message }));
  assert.equal(result.kind, "captured");
  assert.equal(env.state.inquiries.get(id).name, "😀".repeat(100));
  assert.equal(env.state.inquiries.get(id).message, message);
});

test("consent withdrawal permits an identical retry without changing stored attribution", async () => {
  const env = setup();
  await env.submit(form({ attribution: attribution() }), { analyticsConsent: true });
  const result = await env.submit(form({ attribution: undefined }), { analyticsConsent: false });
  assert.equal(result.kind, "existing");
  assert.equal(env.state.inquiries.get(id).utm_source, "google");
  assert.equal(env.deliveries.length, 2);
});

test("honeypot and invalid, future, or too-fast timestamps are spam, not captures", async () => {
  const env = setup();
  for (const input of [{ _hp: "filled" }, { _t: 0 }, { _t: "bad" }, { _t: Date.now() }, { _t: Date.now() + 5000 }]) {
    assert.equal((await env.submit(form(input))).kind, "spam_rejected");
  }
  assert.equal(env.state.calls.length, 0);
});

test("missing or unsafe attribution is omitted without blocking the inquiry", async () => {
  for (const value of [undefined, attribution({ utm_campaign: "person@example.com" }),
    attribution({ landing_page: "/contact?token=secret" }), attribution({ captured_at: "invalid" }),
    attribution({ extra: "private" })]) {
    const env = setup();
    assert.equal((await env.submit(form({ attribution: value, smsConsent: false }), { analyticsConsent: true })).kind, "captured");
    const row = env.state.inquiries.get(id);
    assert.equal(row.utm_source, null);
    assert.equal(row.landing_page, null);
    assert.equal(row.attribution_captured_at, null);
    assert.equal(row.sms_consent_version, null);
  }
});

test("attribution is omitted without explicit analytics consent", async () => {
  for (const options of [undefined, { analyticsConsent: false }]) {
    const env = setup();
    assert.equal((await env.submit(form({ attribution: attribution() }), options)).kind, "captured");
    assert.equal(env.state.inquiries.get(id).utm_source, null);
    assert.equal(env.state.inquiries.get(id).attribution_captured_at, null);
  }
});

test("independent integration failures do not undo capture or trigger retry", async () => {
  for (const [email, ghl] of [["failed", "accepted"], ["accepted", "unknown"], [new Error("timeout"), "accepted"]]) {
    const env = setup();
    env.outcomes.email = email;
    env.outcomes.ghl = ghl;
    const result = await env.submit(form());
    assert.equal(result.kind, "captured");
    const expectedEmail = email instanceof Error ? "unknown" : email;
    assert.equal(result.email.status, expectedEmail);
    assert.equal(result.ghl.status, ghl);
    assert.equal(env.state.inquiries.get(id).email_status, expectedEmail);
    assert.equal(env.state.inquiries.get(id).ghl_status, ghl);
    assert.equal((await env.submit(form())).kind, "existing");
    assert.equal(env.deliveries.length, 2);
  }
});

test("rehearsal capture records simulated delivery without invoking providers", async () => {
  const env = setup({ rehearsal: true });
  const result = await env.submit(form());
  assert.equal(result.kind, "captured");
  assert.equal(result.email.status, "accepted");
  assert.equal(result.ghl.status, "accepted");
  assert.equal(env.state.inquiries.get(id).email_status, "accepted");
  assert.equal(env.state.inquiries.get(id).ghl_status, "accepted");
  assert.deepEqual(env.deliveries, []);
  assert.equal((await env.submit(form())).kind, "existing");
  assert.deepEqual(env.deliveries, []);
});

test("invalid rehearsal configuration fails capture before writes or provider calls", async () => {
  const env = setup({ databaseFailure: true });
  assert.equal((await env.submit(form())).kind, "persistence_failure");
  assert.equal(env.state.calls.length, 0);
  assert.deepEqual(env.deliveries, []);
  assert.deepEqual(env.errors, ["[contact] Inquiry persistence or database connection failed.\n"]);
});

test("real rehearsal rejects nonmatching email and SMS consent before any writes or deliveries", async () => {
  for (const input of [
    { email: "other@example.test", smsConsent: false },
    { email: "jane@example.com", smsConsent: true },
    { email: "other@example.test", smsConsent: true },
  ]) {
    const env = setup({ rehearsal: true, rehearsalTestEmail: "jane@example.com" });
    assert.equal((await env.submit(form(input))).kind, "validation_failure");
    assert.equal(env.state.calls.length, 0);
    assert.deepEqual(env.deliveries, []);
  }
});

test("real rehearsal uses test recipient for email and GHL after commit, once only", async () => {
  const mails = [];
  const webhooks = [];
  const delivery = load("@/lib/contact/delivery", {
    "server-only": {},
    "@react-email/render": { render: async () => "<html>test</html>" },
    "nodemailer": { createTransport: () => ({ sendMail: async (message) => {
      mails.push(message);
      return { accepted: ["jane@example.com"], rejected: [] };
    } }) },
    "react": { createElement: () => ({}) },
    "@/lib/email/contact/contact-form-submission": { ContactFormSubmissionEmail() {} },
  }, {
    process: { env: {
      SMTP_HOST: "smtp.invalid", SMTP_PORT: "587", SMTP_USER: "user", SMTP_PASS: "pass",
      SMTP_FROM: "sender@example.test", SMTP_CONTACT_EMAIL: "production-admin@example.test",
      GHL_WEBHOOK_URL_CONTACT_FORM: "https://example.invalid/webhook",
    } },
    fetch: async (_url, options) => {
      webhooks.push(JSON.parse(options.body));
      return { ok: true, status: 200 };
    },
  });
  const env = setup({
    rehearsal: true, rehearsalTestEmail: "jane@example.com",
    sendContactEmail: delivery.sendContactEmail, sendContactToGhl: delivery.sendContactToGhl,
  });
  const request = form({ smsConsent: false });
  const result = await env.submit(request);
  assert.equal(result.kind, "captured");
  assert.equal(result.email.status, "accepted");
  assert.equal(result.ghl.status, "accepted");
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, "jane@example.com");
  assert.equal(webhooks.length, 1);
  assert.equal(webhooks[0].email, "jane@example.com");
  assert.equal(webhooks[0].smsConsent, false);
  assert.deepEqual(webhooks[0].tags, ["website-contact-form-inquiry"]);
  assert.equal((await env.submit(request)).kind, "existing");
  assert.equal(mails.length, 1);
  assert.equal(webhooks.length, 1);
});

test("tracking errors are explicit and a failed claim does not call that provider", async () => {
  const env = setup();
  env.state.failTracking = "email:claim";
  const result = await env.submit(form());
  assert.equal(result.kind, "captured");
  assert.equal(result.email.status, "unknown");
  assert.equal(result.email.trackingError, true);
  assert.equal(result.ghl.status, "accepted");
  assert.deepEqual(env.deliveries, ["ghl"]);
  assert.equal(env.state.inquiries.get(id).email_status, "pending");
  assert.deepEqual(env.errors, ["[contact] Could not record email delivery attempt.\n"]);
});

test("a failed outcome update reports unknown without resending the provider request", async () => {
  const env = setup();
  env.state.failTracking = "ghl:result";
  const result = await env.submit(form());
  assert.equal(result.kind, "captured");
  assert.equal(result.email.status, "accepted");
  assert.equal(result.ghl.status, "unknown");
  assert.equal(result.ghl.trackingError, true);
  assert.equal(env.state.inquiries.get(id).ghl_status, "processing");
  assert.deepEqual(env.errors, ["[contact] Could not record ghl delivery outcome.\n"]);
  assert.equal((await env.submit(form())).kind, "existing");
  assert.equal(env.deliveries.length, 2);
});

test("delivery adapters preserve the webhook contract and report provider outcomes", async () => {
  const calls = [];
  const errors = [];
  let response = { ok: true, status: 200 };
  let mailOutcome = { accepted: ["admin@example.test"], rejected: [] };
  let networkError = false;
  const delivery = load("@/lib/contact/delivery", {
    "server-only": {},
    "@react-email/render": { render: async () => "<html>test</html>" },
    "nodemailer": { createTransport: () => ({ sendMail: async (message) => {
      calls.push({ mail: message });
      if (mailOutcome instanceof Error) throw mailOutcome;
      return mailOutcome;
    } }) },
    "react": { createElement: () => ({}) },
    "@/lib/email/contact/contact-form-submission": { ContactFormSubmissionEmail() {} },
  }, {
    process: {
      env: {
        SMTP_HOST: "smtp.invalid", SMTP_PORT: "587", SMTP_USER: "user", SMTP_PASS: "pass",
        SMTP_FROM: "sender@example.test", SMTP_CONTACT_EMAIL: "admin@example.test",
        GHL_WEBHOOK_URL_CONTACT_FORM: "https://example.invalid/webhook",
      },
      stderr: { write: (message) => errors.push(message) },
    },
    fetch: async (url, options) => {
      calls.push({ url, options });
      if (networkError) throw new Error("private provider details");
      return response;
    },
  });
  const input = {
    submissionId: id, name: "Jane Doe", email: "jane@example.com", phone: "2105550101",
    company: "Example Co", message: "Hello", smsConsent: true, attribution: attribution(),
  };
  assert.equal(await delivery.sendContactEmail(input), "accepted");
  assert.equal(calls.find((call) => call.mail).mail.to, "admin@example.test");
  assert.equal(await delivery.sendContactToGhl(input), "accepted");
  const payload = JSON.parse(calls.find((call) => call.options).options.body);
  assert.deepEqual(payload, {
    name: input.name, email: input.email, phone: input.phone, company: input.company,
    message: input.message, source: "Website Contact Form - Inquiry", status: "new",
    smsConsent: true, tags: ["website-contact-form-inquiry", "sms-consent-given"],
    submissionId: id, utmSource: "google", utmMedium: "cpc",
    utmCampaign: "tracking_validation", utmContent: "ad_a",
    landingPage: "/contact", referringDomain: "google.com",
  });
  response = { ok: false, status: 400 };
  assert.equal(await delivery.sendContactToGhl(input), "failed");
  response = { ok: false, status: 503 };
  assert.equal(await delivery.sendContactToGhl(input), "unknown");
  networkError = true;
  assert.equal(await delivery.sendContactToGhl(input), "unknown");
  mailOutcome = { accepted: [], rejected: ["private@example.test"] };
  assert.equal(await delivery.sendContactEmail(input), "failed");
  mailOutcome = Object.assign(new Error("private credentials"), { responseCode: 550 });
  assert.equal(await delivery.sendContactEmail(input), "failed");
  mailOutcome = new Error("private credentials");
  assert.equal(await delivery.sendContactEmail(input), "unknown");
  assert.deepEqual(errors, [
    "[contact] GHL webhook did not confirm acceptance.\n",
    "[contact] GHL webhook did not confirm acceptance.\n",
    "[contact] GHL webhook outcome is unknown.\n",
    "[contact] Email provider did not confirm acceptance.\n",
    "[contact] Email provider did not confirm acceptance.\n",
    "[contact] Email provider did not confirm acceptance.\n",
  ]);
});

test("GHL receives only consented, validated attribution from the persisted inquiry", async () => {
  for (const [label, submittedAttribution, consent, expectedAttribution] of [
    ["full", attribution(), true, {
      utmSource: "google", utmMedium: "cpc", utmCampaign: "tracking_validation",
      utmContent: "ad_a", landingPage: "/contact", referringDomain: "google.com",
    }],
    ["partial", attribution({ utm_medium: null, utm_content: null, referring_domain: null }), true, {
      utmSource: "google", utmCampaign: "tracking_validation", landingPage: "/contact",
    }],
    ["denied", attribution(), false, {}],
    ["invalid", attribution({ utm_source: "person@example.com" }), true, {}],
  ]) {
    const calls = [];
    const delivery = load("@/lib/contact/delivery", {
      "server-only": {},
      "@react-email/render": {},
      "nodemailer": {},
      "react": {},
      "@/lib/email/contact/contact-form-submission": {},
    }, {
      process: { env: { GHL_WEBHOOK_URL_CONTACT_FORM: "https://example.invalid/webhook" } },
      fetch: async (_url, options) => {
        calls.push(JSON.parse(options.body));
        return { ok: true, status: 200 };
      },
    });
    const env = setup({ sendContactToGhl: delivery.sendContactToGhl });
    const request = form({ attribution: submittedAttribution, submissionId: id.toUpperCase(), smsConsent: false });
    const result = await env.submit(request, { analyticsConsent: consent });
    assert.equal(result.kind, "captured", label);
    assert.equal(result.ghl.status, "accepted", label);
    const row = env.state.inquiries.get(id);
    assert.equal(row.utm_source, expectedAttribution.utmSource ?? null, label);
    assert.equal(row.landing_page, expectedAttribution.landingPage ?? null, label);
    assert.deepEqual(calls, [{
      name: "Jane Doe", email: "jane@example.com", phone: "2105550101",
      company: "Example Co", message: " Hello\nworld ",
      source: "Website Contact Form - Inquiry", status: "new",
      smsConsent: false, tags: ["website-contact-form-inquiry"],
      submissionId: id, ...expectedAttribution,
    }], label);
    assert.equal((await env.submit(request, { analyticsConsent: consent })).kind, "existing", label);
    assert.equal(calls.length, 1, label);
    assert.equal(env.state.inquiries.get(id).ghl_status, "accepted", label);
  }
});
