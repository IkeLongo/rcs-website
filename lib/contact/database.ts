import "server-only";

import mysql, { type PoolConnection, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { z } from "zod";
import { ovhPool, withTx } from "@/lib/db/mysql";
import { logContactError } from "@/lib/contact/log";

type ContactDatabase = {
  rehearsal: boolean;
  rehearsalTestEmail: string | null;
  withTx<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T>;
  execute(sql: string, params: string[]): Promise<ResultSetHeader>;
};

const productionDatabase: ContactDatabase = {
  rehearsal: false,
  rehearsalTestEmail: null,
  withTx,
  async execute(sql, params) {
    const [result] = await ovhPool.execute<ResultSetHeader>(sql, params);
    return result;
  },
};

let rehearsalPool: mysql.Pool | undefined;

export function getContactDatabase(): ContactDatabase {
  const mode = process.env.RCC_CONTACT_REHEARSAL;
  const realDelivery = process.env.RCC_REHEARSAL_REAL_DELIVERY;
  if (realDelivery !== undefined && realDelivery !== "0" && realDelivery !== "1") {
    throw new Error("Invalid rehearsal delivery configuration.");
  }
  if (mode === undefined || mode === "0") {
    if (realDelivery === "1") throw new Error("Real rehearsal delivery requires contact rehearsal mode.");
    return productionDatabase;
  }
  if (mode !== "1" || process.env.NODE_ENV !== "development" ||
      process.env.VERCEL || process.env.VERCEL_ENV) {
    throw new Error("Contact rehearsal mode is permitted only in local development.");
  }

  const { RCC_REHEARSAL_DB_HOST: host, RCC_REHEARSAL_DB_PORT: port,
    RCC_REHEARSAL_DB_USER: user, RCC_REHEARSAL_DB_PASS: password,
    RCC_REHEARSAL_DB_SCHEMA: database } = process.env;
  if (host !== "127.0.0.1" || port !== "3307" || user !== "rcc_rehearsal_app" ||
      database !== "rivercity_rehearsal" || !password || !password.trim()) {
    throw new Error("Missing or invalid dedicated rehearsal database configuration.");
  }

  let rehearsalTestEmail: string | null = null;
  if (realDelivery === "1") {
    const email = z.string().trim().email().max(100).transform((value) => value.toLowerCase())
      .safeParse(process.env.RCC_REHEARSAL_TEST_EMAIL);
    if (!email.success) throw new Error("Missing or invalid rehearsal test email.");
    rehearsalTestEmail = email.data;
  }

  rehearsalPool ??= mysql.createPool({
    host, port: 3307, user, password, database,
    waitForConnections: true, connectionLimit: 6, queueLimit: 0,
    timezone: "Z", dateStrings: true,
  });
  const pool = rehearsalPool;

  async function verifiedConnection(): Promise<PoolConnection> {
    let conn: PoolConnection;
    try {
      conn = await pool.getConnection();
    } catch (error) {
      logContactError("Rehearsal database connection failed.");
      throw error;
    }
    try {
      const [rows] = await conn.execute<RowDataPacket[]>(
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
      logContactError("Rehearsal database identity or session verification failed.");
      throw error;
    }
  }

  return {
    rehearsal: true,
    rehearsalTestEmail,
    async withTx<T>(fn: (conn: PoolConnection) => Promise<T>) {
      const conn = await verifiedConnection();
      try {
        await conn.beginTransaction();
        const result = await fn(conn);
        await conn.commit();
        return result;
      } catch (error) {
        await conn.rollback();
        throw error;
      } finally {
        conn.release();
      }
    },
    async execute(sql, params) {
      const conn = await verifiedConnection();
      try {
        const [result] = await conn.execute<ResultSetHeader>(sql, params);
        return result;
      } finally {
        conn.release();
      }
    },
  };
}
