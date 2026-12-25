import { readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";

async function main() {
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!url) throw new Error("缺少 DIRECT_URL / DATABASE_URL");

  const sql = readFileSync(path.join(process.cwd(), "db", "schema.sql"), "utf8");
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query(sql);
    const t = await client.query(
      `select table_name from information_schema.tables
        where table_schema='public' and table_name in ('notes','chunks','runs') order by 1`,
    );
    const ext = await client.query(`select extversion from pg_extension where extname='vector'`);
    console.log("tables:", t.rows.map((r) => r.table_name).join(", "));
    console.log("pgvector:", ext.rows[0]?.extversion ?? "missing");
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error("db:init failed:", e.message);
  process.exit(1);
});
