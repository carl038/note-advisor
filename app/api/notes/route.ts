import { NextResponse } from "next/server";
import { z } from "zod";
import { pool, query } from "@/lib/db";
import { embed } from "@/lib/llm";
import { chunkText, toVectorLiteral } from "@/lib/rag";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type NoteRow = {
  id: number;
  title: string;
  category: string;
  tags: string[];
  status: string;
  chunkCount: number;
  createdAt: string;
};

const listSql = `
  select id, title, category, tags, status,
         chunk_count as "chunkCount", created_at as "createdAt"
    from notes
   order by created_at desc, id desc
`;

const createSchema = z.object({
  title: z.string().trim().min(2).max(80),
  body: z.string().trim().min(10).max(20000),
  category: z.string().trim().max(20).optional(),
  tags: z.array(z.string().trim().min(1).max(20)).max(10).optional(),
});

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const category = searchParams.get("category")?.trim();
  const q = searchParams.get("q")?.trim();

  const rows = await query<NoteRow>(
    `select * from (${listSql}) t
      where ($1::text is null or t.category = $1)
        and ($2::text is null or t.title ilike '%' || $2 || '%')
      order by t."createdAt" desc`,
    [category || null, q || null],
  );
  return NextResponse.json({ notes: rows });
}

export async function POST(request: Request) {
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "请求参数不合法", detail: parsed.error.issues[0]?.message }, { status: 400 });
  }
  const { title, body, category = "其他", tags = [] } = parsed.data;

  // 1) 先分块 + 向量化（失败不会留下脏数据）
  const chunks = chunkText(body);
  if (chunks.length === 0) {
    return NextResponse.json({ error: "正文太短，无法分块" }, { status: 400 });
  }

  let vectors: number[][];
  try {
    vectors = await embed(chunks);
  } catch (e) {
    return NextResponse.json({ error: "向量化失败，请稍后再试", detail: (e as Error).message }, { status: 502 });
  }

  // 2) 事务写入 notes + chunks
  const client = await pool.connect();
  try {
    await client.query("begin");
    const ins = await client.query<{ id: number }>(
      `insert into notes (title, body, category, tags, status, chunk_count)
       values ($1, $2, $3, $4, 'ready', $5) returning id`,
      [title, body, category, tags, chunks.length],
    );
    const id = ins.rows[0].id;
    for (let i = 0; i < chunks.length; i++) {
      await client.query("insert into chunks (note_id, idx, content, embedding) values ($1, $2, $3, $4::vector)", [
        id,
        i,
        chunks[i],
        toVectorLiteral(vectors[i]),
      ]);
    }
    await client.query("commit");

    const rows = await query<NoteRow>(
      `select id, title, category, tags, status,
              chunk_count as "chunkCount", created_at as "createdAt"
         from notes where id = $1`,
      [id],
    );
    return NextResponse.json({ note: rows[0], chunkCount: chunks.length }, { status: 201 });
  } catch (e) {
    await client.query("rollback").catch(() => {});
    return NextResponse.json({ error: "写入失败", detail: (e as Error).message }, { status: 500 });
  } finally {
    client.release();
  }
}
