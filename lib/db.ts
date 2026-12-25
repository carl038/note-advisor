import { Pool } from "pg";
import { env } from "./env";

/**
 * 全进程一个连接池。
 * 注意：Supabase Transaction pooler(6543) 不支持会话级特性（如 LISTEN、named prepared statement），
 * 这里所有 SQL 都是普通参数化查询，不用 $1 之外的会话状态，放心。
 */
const globalForPg = globalThis as unknown as { __pgPool?: Pool };

export const pool =
  globalForPg.__pgPool ??
  new Pool({
    connectionString: env.databaseUrl,
    ssl: { rejectUnauthorized: false },
    max: 5,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 12_000,
  });

if (process.env.NODE_ENV !== "production") {
  globalForPg.__pgPool = pool;
}

export async function query<T extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await pool.query(text, params);
  return res.rows as T[];
}
