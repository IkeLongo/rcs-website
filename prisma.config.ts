import { loadEnvConfig } from "@next/env";
import { defineConfig } from "prisma/config";

loadEnvConfig(process.cwd(), true);

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

const host = requiredEnv("PRISMA_DB_HOST");
const port = requiredEnv("PRISMA_DB_PORT");
const user = requiredEnv("PRISMA_DB_USER");
const password = requiredEnv("PRISMA_DB_PASS");
const schema = requiredEnv("PRISMA_DB_SCHEMA");
if (
  host !== "127.0.0.1" ||
  port !== "3307" ||
  user !== "rcc_introspection" ||
  schema !== "rivercity_db"
) {
  throw new Error("Invalid Prisma database connection settings.");
}

const url = new URL(`mysql://${host}:${port}`);
url.username = encodeURIComponent(user);
url.password = encodeURIComponent(password);
url.pathname = `/${encodeURIComponent(schema)}`;

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: { url: url.toString() },
});
