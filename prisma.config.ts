import { loadEnvConfig } from "@next/env";
import { defineConfig } from "prisma/config";

loadEnvConfig(process.cwd(), true);

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

const host = requiredEnv("OVH_DB_HOST");
const port = requiredEnv("OVH_DB_PORT");
if (
  /[/?#@\\\s]/.test(host) ||
  !/^\d+$/.test(port) ||
  Number(port) < 1 ||
  Number(port) > 65535
) {
  throw new Error("Invalid OVH database host or port.");
}

let url: URL;
try {
  url = new URL(`mysql://${host}:${port}`);
} catch {
  throw new Error("Invalid OVH database host or port.");
}
url.username = encodeURIComponent(requiredEnv("OVH_DB_USER"));
url.password = encodeURIComponent(requiredEnv("OVH_DB_PASS"));
url.pathname = `/${encodeURIComponent(requiredEnv("OVH_DB_SCHEMA"))}`;
url.searchParams.set("sslaccept", "strict");
if (process.env.OVH_DB_SSL_CA) {
  url.searchParams.set("sslcert", process.env.OVH_DB_SSL_CA);
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: { url: url.toString() },
});
