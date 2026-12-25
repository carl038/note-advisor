/**
 * npm run seed
 * 把 data/seed-notes.json 的 20 条笔记写入 notes，分块 + 向量化写入 chunks。
 * 幂等：同标题已存在则跳过（加 --reset 先清空再导）。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { chunkText, toVectorLiteral } from "../lib/rag";
import { embed } from "../lib/llm";
import { env } from "../lib/env";

type SeedNote = { title: string; category: string; tags: string[]; body: string };

async function main() {
  const reset = process.argv.includes("--reset");
  const notes: SeedNote[] = JSON.parse(
    readFileSync(path.join(process.cwd(), "data", "seed-notes.json"), "utf8"),
  );

  const client = new Client({ connectionString: env.databaseUrlDirect, ssl: { rejectUnauthorized: false } });
  await client.connect();

  try {
    if (reset) {
      await client.query("truncate table chunks, notes restart identity cascade");
      console.log("已清空 notes / chunks");
    }

    let created = 0;
    let skipped = 0;
    let totalChunks = 0;

    for (const note of notes) {
      const existed = await client.query("select 1 from notes where title = $1 limit 1", [note.title]);
      if (existed.rowCount) {
        skipped++;
        continue;
      }

      const chunks = chunkText(note.body);
      const vectors = await embed(chunks);

      const inserted = await client.query<{ id: string }>(
        `insert into notes (title, body, category, tags, status, chunk_count)
         values ($1, $2, $3, $4, 'ready', $5) returning id`,
        [note.title, note.body, note.category, note.tags, chunks.length],
      );
      const noteId = inserted.rows[0].id;

      for (let i = 0; i < chunks.length; i++) {
        await client.query("insert into chunks (note_id, idx, content, embedding) values ($1, $2, $3, $4::vector)", [
          noteId,
          i,
          chunks[i],
          toVectorLiteral(vectors[i]),
        ]);
      }

      created++;
      totalChunks += chunks.length;
      console.log(`  + [${note.category}] ${note.title} → ${chunks.length} 块`);
    }

    const stat = await client.query<{ notes: string; chunks: string }>(
      "select (select count(*) from notes) as notes, (select count(*) from chunks) as chunks",
    );
    console.log(
      `\n完成：新增 ${created} 条（跳过 ${skipped} 条），本次写入 ${totalChunks} 块；库中共 ${stat.rows[0].notes} 条笔记 / ${stat.rows[0].chunks} 块`,
    );
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error("seed 失败：", e.message);
  process.exit(1);
});
