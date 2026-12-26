const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const validEnv = {
  NODE_ENV: "development",
  RCC_CONTACT_REHEARSAL: "1",
  RCC_REHEARSAL_DB_HOST: "127.0.0.1",
  RCC_REHEARSAL_DB_PORT: "3307",
  RCC_REHEARSAL_DB_USER: "rcc_rehearsal_app",
  RCC_REHEARSAL_DB_PASS: "synthetic-password",
  RCC_REHEARSAL_DB_SCHEMA: "rivercity_rehearsal",
};

function setup(env = validEnv) {
  const calls = [];
  const errors = [];
  const state = {
    identity: [{ selected_database: "rivercity_rehearsal", authenticated_user: "rcc_rehearsal_app@localhost" }],
    failConnection: false,
  };
  const connection = {
    async execute(sql) {
      if (sql.startsWith("SELECT DATABASE()")) {
        calls.push("identity");
        return [state.identity];
      }
      if (sql.startsWith("SET time_zone")) {
        calls.push("timezone");
        return [{}];
      }
      calls.push("write");
      return [{ affectedRows: 1 }];
    },
    async beginTransaction() { calls.push("begin"); },
    async commit() { calls.push("commit"); },
    async rollback() { calls.push("rollback"); },
    release() { calls.push("release"); },
  };
  const mysql = {
    createPool(config) {
      calls.push({ pool: config });
      return { async getConnection() {
        calls.push("checkout");
        if (state.failConnection) throw new Error("private connection details");
        return connection;
      } };
    },
  };
  const production = {
    withTx: async (fn) => { calls.push("production-tx"); return fn(connection); },
    ovhPool: { execute: async () => { calls.push("production-write"); return [{ affectedRows: 1 }]; } },
  };
  const source = ts.transpileModule(
    fs.readFileSync(path.resolve(__dirname, "../../lib/contact/database.ts"), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } },
  ).outputText;
  const exports = {};
  vm.runInNewContext(source, {
    exports, process: { env: { ...env } },
    require(name) {
      if (name === "server-only") return {};
      if (name === "mysql2/promise") return mysql;
      if (name === "zod") return require("zod");
      if (name === "@/lib/contact/log") return { logContactError: (message) => errors.push(message) };
      if (name === "@/lib/db/mysql") return production;
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  return { calls, errors, state, getDatabase: exports.getContactDatabase };
}

test("disabled rehearsal preserves the existing production database path", async () => {
  for (const flag of [undefined, "0"]) {
    const env = setup({ NODE_ENV: "production", RCC_CONTACT_REHEARSAL: flag });
    const db = env.getDatabase();
    assert.equal(db.rehearsal, false);
    await db.withTx(async () => {});
    await db.execute("UPDATE", []);
    assert.deepEqual(env.calls, ["production-tx", "production-write"]);
  }
});

test("rehearsal rejects invalid configuration and hosted or production environments", () => {
  const invalid = [
    { RCC_CONTACT_REHEARSAL: "true" },
    { NODE_ENV: "production" }, { NODE_ENV: "test" }, { VERCEL: "1" }, { VERCEL_ENV: "production" },
    { RCC_REHEARSAL_DB_HOST: "localhost" }, { RCC_REHEARSAL_DB_PORT: "3306" },
    { RCC_REHEARSAL_DB_USER: "other" }, { RCC_REHEARSAL_DB_SCHEMA: "rivercity_db" },
    { RCC_REHEARSAL_DB_PASS: "  " },
    ...["RCC_REHEARSAL_DB_HOST", "RCC_REHEARSAL_DB_PORT", "RCC_REHEARSAL_DB_USER",
      "RCC_REHEARSAL_DB_PASS", "RCC_REHEARSAL_DB_SCHEMA"].map((key) => ({ [key]: undefined })),
  ];
  for (const overrides of invalid) {
    const env = setup({ ...validEnv, ...overrides, OVH_DB_HOST: "must-not-be-used" });
    assert.throws(() => env.getDatabase());
    assert.deepEqual(env.calls, []);
  }
});

test("real delivery requires explicit rehearsal, a valid test email and valid database settings", () => {
  for (const overrides of [
    { RCC_CONTACT_REHEARSAL: undefined, RCC_REHEARSAL_REAL_DELIVERY: "1" },
    { RCC_CONTACT_REHEARSAL: "0", RCC_REHEARSAL_REAL_DELIVERY: "1" },
    { RCC_REHEARSAL_REAL_DELIVERY: "yes" },
    { RCC_REHEARSAL_REAL_DELIVERY: "1", RCC_REHEARSAL_TEST_EMAIL: undefined },
    { RCC_REHEARSAL_REAL_DELIVERY: "1", RCC_REHEARSAL_TEST_EMAIL: "invalid" },
    { RCC_REHEARSAL_REAL_DELIVERY: "1", RCC_REHEARSAL_TEST_EMAIL: "test@example.test", NODE_ENV: "production" },
    { RCC_REHEARSAL_REAL_DELIVERY: "1", RCC_REHEARSAL_TEST_EMAIL: "test@example.test", VERCEL: "1" },
    { RCC_REHEARSAL_REAL_DELIVERY: "1", RCC_REHEARSAL_TEST_EMAIL: "test@example.test", RCC_REHEARSAL_DB_SCHEMA: "rivercity_db" },
  ]) {
    const env = setup({ ...validEnv, ...overrides });
    assert.throws(() => env.getDatabase());
    assert.deepEqual(env.calls, []);
  }
  const env = setup({ ...validEnv, RCC_REHEARSAL_REAL_DELIVERY: "1", RCC_REHEARSAL_TEST_EMAIL: " Test@Example.test " });
  const db = env.getDatabase();
  assert.equal(db.rehearsal, true);
  assert.equal(db.rehearsalTestEmail, "test@example.test");
  assert.equal(env.calls.length, 1);
  assert.equal(setup(validEnv).getDatabase().rehearsalTestEmail, null);
  assert.equal(setup({
    ...validEnv, RCC_REHEARSAL_REAL_DELIVERY: "0", RCC_REHEARSAL_TEST_EMAIL: "test@example.test",
  }).getDatabase().rehearsalTestEmail, null);
});

test("rehearsal verifies each checked-out connection before transactions and status updates", async () => {
  const env = setup();
  const db = env.getDatabase();
  assert.equal(db.rehearsal, true);
  assert.equal(env.calls[0].pool.host, "127.0.0.1");
  assert.equal(env.calls[0].pool.user, "rcc_rehearsal_app");
  assert.equal(env.calls[0].pool.database, "rivercity_rehearsal");
  await db.withTx(async (conn) => { await conn.execute("INSERT", []); });
  await db.execute("UPDATE", []);
  assert.deepEqual(env.calls.slice(1), [
    "checkout", "identity", "timezone", "begin", "write", "commit", "release",
    "checkout", "identity", "timezone", "write", "release",
  ]);
});

test("identity mismatch fails before any write and releases the connection", async () => {
  for (const identity of [
    [], [{ selected_database: "rivercity_db", authenticated_user: "rcc_rehearsal_app@localhost" }],
    [{ selected_database: "rivercity_rehearsal", authenticated_user: "root@localhost" }],
  ]) {
    const env = setup();
    env.state.identity = identity;
    const db = env.getDatabase();
    await assert.rejects(db.withTx(async (conn) => conn.execute("INSERT", [])));
    await assert.rejects(db.execute("UPDATE", []));
    assert.deepEqual(env.calls.slice(1), ["checkout", "identity", "release", "checkout", "identity", "release"]);
    assert.deepEqual(env.errors, [
      "Rehearsal database identity or session verification failed.",
      "Rehearsal database identity or session verification failed.",
    ]);
  }
});

test("real delivery opt-in does not bypass database identity verification", async () => {
  const env = setup({
    ...validEnv, RCC_REHEARSAL_REAL_DELIVERY: "1", RCC_REHEARSAL_TEST_EMAIL: "test@example.test",
  });
  env.state.identity = [{ selected_database: "rivercity_db", authenticated_user: "rcc_rehearsal_app@localhost" }];
  const db = env.getDatabase();
  await assert.rejects(db.withTx(async (conn) => conn.execute("INSERT", [])));
  assert.deepEqual(env.calls.slice(1), ["checkout", "identity", "release"]);
});

test("connection failures are logged without raw connection details", async () => {
  const env = setup();
  env.state.failConnection = true;
  await assert.rejects(env.getDatabase().execute("UPDATE", []));
  assert.deepEqual(env.errors, ["Rehearsal database connection failed."]);
  assert.deepEqual(env.calls.slice(1), ["checkout"]);
});

test("rehearsal transaction failures roll back and release the verified connection", async () => {
  const env = setup();
  const db = env.getDatabase();
  await assert.rejects(db.withTx(async () => { throw new Error("synthetic failure"); }));
  assert.deepEqual(env.calls.slice(1), ["checkout", "identity", "timezone", "begin", "rollback", "release"]);
});
