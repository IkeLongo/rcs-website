const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

if (process.env.RCC_RUN_REHEARSAL_TESTS !== "1") {
  test("contact rehearsal integration tests", { skip: "Set RCC_RUN_REHEARSAL_TESTS=1 to opt in" }, () => {});
} else {
  const { RCC_REHEARSAL_DB_HOST, RCC_REHEARSAL_DB_PORT, RCC_REHEARSAL_DB_USER,
    RCC_REHEARSAL_DB_PASS, RCC_REHEARSAL_DB_SCHEMA } = process.env;
  if (RCC_REHEARSAL_DB_HOST !== "127.0.0.1" || RCC_REHEARSAL_DB_PORT !== "3307" ||
      RCC_REHEARSAL_DB_USER !== "rcc_rehearsal_app" ||
      RCC_REHEARSAL_DB_SCHEMA !== "rivercity_rehearsal" ||
      typeof RCC_REHEARSAL_DB_PASS !== "string" || RCC_REHEARSAL_DB_PASS.trim().length === 0) {
    throw new Error("Missing or invalid dedicated rehearsal database configuration.");
  }

  const mysql = require("mysql2/promise");
  const pool = mysql.createPool({
    host: RCC_REHEARSAL_DB_HOST,
    port: 3307,
    user: RCC_REHEARSAL_DB_USER,
    password: RCC_REHEARSAL_DB_PASS,
    database: RCC_REHEARSAL_DB_SCHEMA,
    waitForConnections: true,
    connectionLimit: 6,
    queueLimit: 0,
    timezone: "Z",
    dateStrings: true,
  });

  const barriers = new Map();
  const forcedDuplicates = new Map();
  const outcomes = new Map();
  const deliveries = [];
  let writeAttempts = 0;

  async function verifiedConnection() {
    const conn = await pool.getConnection();
    try {
      const [rows] = await conn.execute(
        "SELECT DATABASE() AS selected_database, CURRENT_USER() AS authenticated_user",
      );
      if (rows.length !== 1 || rows[0].selected_database !== "rivercity_rehearsal" ||
          typeof rows[0].authenticated_user !== "string" ||
          !/^rcc_rehearsal_app@.+$/.test(rows[0].authenticated_user)) {
        throw new Error("Rehearsal database identity verification failed.");
      }
      await conn.execute("SET time_zone = '+00:00'");
      return conn;
    } catch (error) {
      conn.release();
      throw error;
    }
  }

  async function execute(sql, params = []) {
    const conn = await verifiedConnection();
    try {
      if (/^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql)) writeAttempts++;
      return await conn.execute(sql, params);
    } finally {
      conn.release();
    }
  }

  async function withTx(callback) {
    const conn = await verifiedConnection();
    try {
      await conn.beginTransaction();
      const result = await callback({
        async execute(sql, params = []) {
          if (/^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql)) writeAttempts++;
          let values = params;
          let forced;
          if (/^\s*INSERT INTO contact_inquiries\b/i.test(sql) && forcedDuplicates.has(params[1])) {
            values = [...params];
            forced = forcedDuplicates.get(params[1]);
            values[1] = forced.blocker;
          }
          let result;
          try {
            result = await conn.execute(sql, values);
          } catch (error) {
            if (forced && error.code === "ER_DUP_ENTRY") forced.violations++;
            throw error;
          }
          if (/FROM contact_inquiries WHERE submission_id = \?/i.test(sql) && barriers.has(params[0])) {
            await barriers.get(params[0]).arrive();
          }
          return result;
        },
      });
      await conn.commit();
      return result;
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
  }

  function synchronizeReads(submissionId) {
    let count = 0;
    let release;
    let reject;
    const waiting = new Promise((resolve, fail) => { release = resolve; reject = fail; });
    // Both connections may fail before either reaches the barrier.
    waiting.catch(() => {});
    const timer = setTimeout(() => reject(new Error("Timed out synchronizing concurrent reads.")), 15000);
    barriers.set(submissionId, {
      cancel() { clearTimeout(timer); },
      async arrive() {
        count++;
        if (count === 2) {
          clearTimeout(timer);
          barriers.delete(submissionId);
          release();
        }
        await waiting;
      },
    });
  }

  function loadSubmission() {
    const root = path.resolve(__dirname, "../..");
    const modules = new Map();
    const overrides = {
      "server-only": {},
      "@/lib/contact/database": {
        getContactDatabase: () => ({
          rehearsal: false,
          rehearsalTestEmail: null,
          withTx,
          async execute(sql, params) {
            const [result] = await execute(sql, params);
            return result;
          },
        }),
      },
      "@/lib/contact/delivery": {
        async sendContactEmail(input) {
          deliveries.push({ channel: "email", submissionId: input.submissionId });
          return outcomes.get(input.submissionId)?.email ?? "accepted";
        },
        async sendContactToGhl(input) {
          deliveries.push({ channel: "ghl", submissionId: input.submissionId });
          return outcomes.get(input.submissionId)?.ghl ?? "accepted";
        },
      },
    };
    function load(name) {
      if (Object.hasOwn(overrides, name)) return overrides[name];
      if (name === "zod") return require("zod");
      if (!name.startsWith("@/lib/analytics/") && name !== "@/lib/contact/submission" &&
          name !== "@/lib/contact/constants" && name !== "@/lib/contact/log") {
        throw new Error(`Unexpected module in rehearsal harness: ${name}`);
      }
      if (modules.has(name)) return modules.get(name);
      const filename = path.join(root, `${name.slice(2)}.ts`);
      const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017,
          jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
        },
      }).outputText;
      const exports = {};
      modules.set(name, exports);
      vm.runInNewContext(source, {
        exports, require: load, URL, Date, Buffer, AbortSignal,
        fetch: () => { throw new Error("Network requests are forbidden in rehearsal tests."); },
        process: { env: {}, stderr: process.stderr }, console,
      }, { filename });
      return exports;
    }
    return load("@/lib/contact/submission").submitContactInquiry;
  }

  function fixture(label, email) {
    const data = {
      email: email ?? `rcc-it-${randomUUID().replace(/-/g, "")}@example.test`,
      submissionId: randomUUID(),
    };
    if (!/^rcc-it-[0-9a-f]{32}@example\.test$/.test(data.email)) {
      throw new Error("Rehearsal fixtures must use generated example.test addresses.");
    }
    console.log(`[rehearsal fixture] ${label} email=${data.email} submission_id=${data.submissionId}`);
    return data;
  }

  function form(item, overrides = {}) {
    return {
      submissionId: item.submissionId,
      name: "Rehearsal Contact",
      email: item.email,
      phone: "2105550101",
      company: "Rehearsal Company",
      message: "Synthetic integration test inquiry.",
      smsConsent: false,
      _hp: "",
      _t: Date.now() - 5000,
      ...overrides,
    };
  }

  const attribution = {
    utm_source: "google",
    utm_medium: "cpc",
    utm_campaign: "tracking_validation",
    utm_content: "ad_a",
    landing_page: "/contact",
    referring_domain: "google.com",
    captured_at: "2026-01-02T03:04:05.123Z",
  };

  async function contactRows(email) {
    const [rows] = await execute(
      "SELECT id, name, email, phone, company, source, status, created_at FROM contacts WHERE email = ?",
      [email],
    );
    return rows;
  }

  async function inquiryRows(submissionId) {
    const [rows] = await execute(
      `SELECT CAST(id AS CHAR) AS id, contact_id, submission_id, name, email, phone, company, message,
              sms_consent, sms_consented_at, sms_consent_version,
              utm_source, utm_medium, utm_campaign, utm_content, landing_page,
              referring_domain, attribution_captured_at,
              email_status, email_last_attempt_at, ghl_status, ghl_last_attempt_at
       FROM contact_inquiries WHERE submission_id = ?`,
      [submissionId],
    );
    return rows;
  }

  async function inquiryCount(contactId) {
    const [rows] = await execute("SELECT COUNT(*) AS total FROM contact_inquiries WHERE contact_id = ?", [contactId]);
    return Number(rows[0].total);
  }

  async function assertUnused(item, existingEmail = false) {
    if (!existingEmail) assert.equal((await contactRows(item.email)).length, 0);
    assert.equal((await inquiryRows(item.submissionId)).length, 0);
  }

  function deliveryCount(submissionId) {
    return deliveries.filter((item) => item.submissionId === submissionId).length;
  }

  async function verifySchema() {
    const [tables] = await execute(
      `SELECT table_name AS table_name, engine AS engine FROM information_schema.tables
       WHERE table_schema = DATABASE() AND table_name IN ('contacts', 'contact_inquiries')`,
    );
    assert.equal(tables.length, 2, "Both migrated tables must exist");
    assert.ok(tables.every((table) => table.engine === "InnoDB"), "Both tables must use InnoDB");
    const [indexes] = await execute(
      `SELECT table_name AS table_name, index_name AS index_name,
              non_unique AS non_unique, seq_in_index AS seq_in_index,
              column_name AS column_name, sub_part AS sub_part
       FROM information_schema.statistics WHERE table_schema = DATABASE()
       AND ((table_name = 'contacts' AND index_name = 'uq_contacts_email')
         OR (table_name = 'contact_inquiries' AND index_name = 'uq_contact_inquiries_submission_id'))`,
    );
    for (const [table, index, column] of [
      ["contacts", "uq_contacts_email", "email"],
      ["contact_inquiries", "uq_contact_inquiries_submission_id", "submission_id"],
    ]) {
      const matching = indexes.filter((row) => row.table_name === table && row.index_name === index);
      assert.equal(matching.length, 1, `Missing expected unique index ${index}`);
      assert.equal(Number(matching[0].non_unique), 0);
      assert.equal(Number(matching[0].seq_in_index), 1);
      assert.equal(matching[0].column_name, column);
      assert.equal(matching[0].sub_part, null);
    }
  }

  test("unified contact workflow against the rehearsal database", async (t) => {
    t.after(async () => {
      for (const barrier of barriers.values()) barrier.cancel();
      await pool.end();
    });
    await verifySchema();
    const submit = loadSubmission();

    await t.test("first submission persists one contact and one inquiry", async () => {
      const item = fixture("first");
      await assertUnused(item);
      assert.equal((await submit(form(item))).kind, "captured");
      const contacts = await contactRows(item.email);
      const inquiries = await inquiryRows(item.submissionId);
      assert.equal(contacts.length, 1);
      assert.equal(inquiries.length, 1);
      assert.equal(Number(inquiries[0].contact_id), Number(contacts[0].id));
      assert.equal(contacts[0].name, "Rehearsal Contact");
      assert.equal(contacts[0].email, item.email);
      assert.equal(contacts[0].phone, "2105550101");
      assert.equal(contacts[0].company, "Rehearsal Company");
      assert.equal(inquiries[0].name, "Rehearsal Contact");
      assert.equal(inquiries[0].email, item.email);
      assert.equal(inquiries[0].phone, "2105550101");
      assert.equal(inquiries[0].company, "Rehearsal Company");
      assert.equal(inquiries[0].message, "Synthetic integration test inquiry.");
      assert.equal(inquiries[0].email_status, "accepted");
      assert.equal(inquiries[0].ghl_status, "accepted");
      assert.ok(inquiries[0].email_last_attempt_at);
      assert.ok(inquiries[0].ghl_last_attempt_at);
      assert.equal(deliveryCount(item.submissionId), 2);
      console.log(`[rehearsal persisted] contact_id=${contacts[0].id} inquiry_id=${inquiries[0].id}`);
    });

    await t.test("identical retry does not create records or redeliver", async () => {
      const item = fixture("retry");
      await assertUnused(item);
      const input = form(item);
      assert.equal((await submit(input)).kind, "captured");
      assert.equal((await submit(input)).kind, "existing");
      const contacts = await contactRows(item.email);
      assert.equal(contacts.length, 1);
      assert.equal((await inquiryRows(item.submissionId)).length, 1);
      assert.equal(await inquiryCount(contacts[0].id), 1);
      assert.equal(deliveryCount(item.submissionId), 2);
    });

    await t.test("concurrent identical submissions create exactly one inquiry", async () => {
      const item = fixture("concurrent-identical");
      await assertUnused(item);
      synchronizeReads(item.submissionId);
      const input = form(item);
      const results = await Promise.all([submit(input), submit(input)]);
      assert.deepEqual(results.map((result) => result.kind).sort(), ["captured", "existing"]);
      assert.equal((await contactRows(item.email)).length, 1);
      assert.equal((await inquiryRows(item.submissionId)).length, 1);
      assert.equal(deliveryCount(item.submissionId), 2);
    });

    await t.test("concurrent conflicts roll back the losing contact update", async () => {
      const first = fixture("conflict-first");
      const second = fixture("conflict-second");
      await assertUnused(first);
      await assertUnused(second);
      assert.equal((await submit(form(first))).kind, "captured");
      assert.equal((await submit(form(second))).kind, "captured");
      const beforeFirst = (await contactRows(first.email))[0];
      const beforeSecond = (await contactRows(second.email))[0];
      const race = fixture("conflict-shared-id", first.email);
      await assertUnused(race, true);
      synchronizeReads(race.submissionId);
      const results = await Promise.all([
        submit(form(race, { name: "Candidate First", company: "Candidate First Co" })),
        submit(form(race, { email: second.email, name: "Candidate Second", company: "Candidate Second Co" })),
      ]);
      assert.deepEqual(results.map((result) => result.kind).sort(), ["captured", "submission_conflict"]);
      const inquiries = await inquiryRows(race.submissionId);
      assert.equal(inquiries.length, 1);
      const firstAfter = (await contactRows(first.email))[0];
      const secondAfter = (await contactRows(second.email))[0];
      if (inquiries[0].email === first.email) {
        assert.equal(firstAfter.name, "Candidate First");
        assert.deepEqual(secondAfter, beforeSecond);
        assert.equal(await inquiryCount(firstAfter.id), 2);
        assert.equal(await inquiryCount(secondAfter.id), 1);
      } else {
        assert.equal(inquiries[0].email, second.email);
        assert.equal(secondAfter.name, "Candidate Second");
        assert.deepEqual(firstAfter, beforeFirst);
        assert.equal(await inquiryCount(firstAfter.id), 1);
        assert.equal(await inquiryCount(secondAfter.id), 2);
      }
      assert.equal(deliveryCount(race.submissionId), 2);
    });

    await t.test("returning customer gets a second inquiry, not a second contact", async () => {
      const first = fixture("returning-first");
      const second = fixture("returning-second", first.email);
      await assertUnused(first);
      await assertUnused(second, true);
      assert.equal((await submit(form(first))).kind, "captured");
      assert.equal((await submit(form(second, { message: "Another inquiry." }))).kind, "captured");
      const contacts = await contactRows(first.email);
      assert.equal(contacts.length, 1);
      assert.equal(await inquiryCount(contacts[0].id), 2);
      assert.equal((await inquiryRows(first.submissionId)).length, 1);
      assert.equal((await inquiryRows(second.submissionId)).length, 1);
    });

    await t.test("returning customer retains source, status and creation time", async () => {
      const first = fixture("metadata-first");
      const second = fixture("metadata-second", first.email);
      await assertUnused(first);
      await assertUnused(second, true);
      assert.equal((await submit(form(first))).kind, "captured");
      const [updated] = await execute(
        "UPDATE contacts SET source = ?, status = ? WHERE email = ?",
        ["rehearsal-integration", "qualified", first.email],
      );
      assert.equal(updated.affectedRows, 1);
      const before = (await contactRows(first.email))[0];
      assert.equal((await submit(form(second, { name: "Updated Contact" }))).kind, "captured");
      const after = (await contactRows(first.email))[0];
      assert.equal(after.id, before.id);
      assert.equal(after.name, "Updated Contact");
      assert.equal(after.source, "rehearsal-integration");
      assert.equal(after.status, "qualified");
      assert.equal(after.created_at, before.created_at);
      assert.equal(await inquiryCount(after.id), 2);
    });

    await t.test("real unique-key insertion failures roll back contact creation and updates", async () => {
      const blocker = fixture("rollback-blocker");
      await assertUnused(blocker);
      assert.equal((await submit(form(blocker))).kind, "captured");
      const before = (await contactRows(blocker.email))[0];
      const fresh = fixture("rollback-new");
      const existing = fixture("rollback-existing", blocker.email);
      await assertUnused(fresh);
      await assertUnused(existing, true);
      for (const item of [fresh, existing]) {
        const forced = { blocker: blocker.submissionId, violations: 0 };
        forcedDuplicates.set(item.submissionId, forced);
        try {
          assert.equal((await submit(form(item, { name: "Must Roll Back" }))).kind, "persistence_failure");
        } finally {
          forcedDuplicates.delete(item.submissionId);
        }
        assert.equal(forced.violations, 1, "The database must reject the duplicate inquiry ID");
        assert.equal((await inquiryRows(item.submissionId)).length, 0);
        assert.equal(deliveryCount(item.submissionId), 0);
      }
      assert.equal((await contactRows(fresh.email)).length, 0);
      assert.deepEqual((await contactRows(blocker.email))[0], before);
      assert.equal(await inquiryCount(before.id), 1);
    });

    for (const channel of ["email", "ghl"]) {
      await t.test(`${channel} failure preserves the inquiry and the other delivery status`, async () => {
        const item = fixture(`${channel}-failure`);
        await assertUnused(item);
        outcomes.set(item.submissionId, { [channel]: "failed" });
        assert.equal((await submit(form(item))).kind, "captured");
        const rows = await inquiryRows(item.submissionId);
        assert.equal(rows.length, 1);
        assert.equal(rows[0][`${channel}_status`], "failed");
        assert.equal(rows[0][channel === "email" ? "ghl_status" : "email_status"], "accepted");
        assert.ok(rows[0][`${channel}_last_attempt_at`]);
        assert.equal((await contactRows(item.email)).length, 1);
        assert.equal((await submit(form(item))).kind, "existing");
        assert.equal(deliveryCount(item.submissionId), 2);
      });
    }

    await t.test("approved attribution persists and survives an identical retry", async () => {
      const item = fixture("attribution");
      await assertUnused(item);
      const input = form(item, { attribution });
      assert.equal((await submit(input, { analyticsConsent: true })).kind, "captured");
      assert.equal((await submit(input, { analyticsConsent: true })).kind, "existing");
      const rows = await inquiryRows(item.submissionId);
      assert.equal(rows.length, 1);
      for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "landing_page", "referring_domain"]) {
        assert.equal(rows[0][key], attribution[key]);
      }
      assert.equal(rows[0].attribution_captured_at, "2026-01-02 03:04:05.123");
      assert.equal(deliveryCount(item.submissionId), 2);
    });

    await t.test("denied analytics consent omits all attribution", async () => {
      const item = fixture("no-consent");
      await assertUnused(item);
      assert.equal((await submit(form(item, { attribution }), { analyticsConsent: false })).kind, "captured");
      const rows = await inquiryRows(item.submissionId);
      assert.equal(rows.length, 1);
      for (const key of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "landing_page", "referring_domain", "attribution_captured_at"]) {
        assert.equal(rows[0][key], null);
      }
    });

    await t.test("SMS consent timestamp and version reflect the submitted choice", async () => {
      const yes = fixture("sms-consent");
      const no = fixture("sms-no-consent");
      await assertUnused(yes);
      await assertUnused(no);
      assert.equal((await submit(form(yes, { smsConsent: true }))).kind, "captured");
      assert.equal((await submit(form(no, { smsConsent: false }))).kind, "captured");
      const yesRow = (await inquiryRows(yes.submissionId))[0];
      const noRow = (await inquiryRows(no.submissionId))[0];
      assert.equal(Number(yesRow.sms_consent), 1);
      assert.ok(yesRow.sms_consented_at);
      assert.equal(yesRow.sms_consent_version, "contact-form-v1");
      assert.equal(Number(noRow.sms_consent), 0);
      assert.equal(noRow.sms_consented_at, null);
      assert.equal(noRow.sms_consent_version, null);
      const [age] = await execute(
        "SELECT TIMESTAMPDIFF(SECOND, sms_consented_at, UTC_TIMESTAMP(3)) AS seconds_old FROM contact_inquiries WHERE submission_id = ?",
        [yes.submissionId],
      );
      assert.ok(Number(age[0].seconds_old) >= 0 && Number(age[0].seconds_old) <= 300);
    });

    await t.test("spam and invalid submissions make no writes", async () => {
      const item = fixture("rejected");
      await assertUnused(item);
      const beforeWrites = writeAttempts;
      assert.equal((await submit(form(item, { _hp: "filled" }))).kind, "spam_rejected");
      assert.equal((await submit(form(item, { message: "" }))).kind, "validation_failure");
      assert.equal(writeAttempts, beforeWrites);
      assert.equal((await contactRows(item.email)).length, 0);
      assert.equal((await inquiryRows(item.submissionId)).length, 0);
      assert.equal(deliveryCount(item.submissionId), 0);
    });
  });
}
