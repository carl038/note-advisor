import { query } from "./db";
import { embed } from "./llm";

export type Hit = {
  chunkId: number;
  noteId: number;
  title: string;
  category: string;
  content: string;
  score: number;
};

const CHUNK_SIZE = 140; // 每块约 180 字
const CHUNK_OVERLAP = 30; // 块间重叠 40 字，避免一句话被切断后两边都检索不到

/**
 * 中文友好的分块：
 * 1) 先按段落（空行）拆，段落仍过长再按句号/问号/感叹号/换行拆；
 * 2) 贪心累加到 CHUNK_SIZE 就落一块；
 * 3) 下一块从上一块末尾 CHUNK_OVERLAP 字开始，保证跨块的语义连续。
 */
export function chunkText(text: string): string[] {
  const clean = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!clean) return [];
  if (clean.length <= CHUNK_SIZE) return [clean];

  const sentences = clean
    .split(/(?<=[。！？!?；;\n])/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let cur = "";

  for (const s of sentences) {
    // 单句就超长：硬切
    if (s.length > CHUNK_SIZE) {
      if (cur) {
        chunks.push(cur);
        cur = "";
      }
      for (let i = 0; i < s.length; i += CHUNK_SIZE - CHUNK_OVERLAP) {
        chunks.push(s.slice(i, i + CHUNK_SIZE));
      }
      continue;
    }
    if (cur.length + s.length > CHUNK_SIZE) {
      chunks.push(cur.trim());
      const tail = cur.slice(-CHUNK_OVERLAP);
      cur = tail + s;
    } else {
      cur += s;
    }
  }
  if (cur.trim()) chunks.push(cur.trim());
  return chunks.filter((c) => c.length > 0);
}

/** pgvector 字面量：[0.1,0.2,...] */
export function toVectorLiteral(v: number[]): string {
  return `[${v.join(",")}]`;
}

/** 关键词 / 句子 → 向量 → pgvector 余弦相似度 top-k */
export async function retrieve(q: string, k = 6, category?: string): Promise<Hit[]> {
  const [vec] = await embed([q]);
  const rows = await query<Hit>(
    `select c.id as "chunkId",
            c.note_id as "noteId",
            n.title,
            n.category,
            c.content,
            (1 - (c.embedding <=> $1::vector))::float8 as score
       from chunks c
       join notes n on n.id = c.note_id
      where ($3::text is null or n.category = $3::text)
      order by c.embedding <=> $1::vector
      limit $2`,
    [toVectorLiteral(vec), k, category ?? null],
  );
  return rows;
}
