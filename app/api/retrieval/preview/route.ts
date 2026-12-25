import { NextResponse } from "next/server";
import { z } from "zod";
import { retrieve } from "@/lib/rag";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  query: z.string().trim().min(1).max(500),
  k: z.number().int().min(1).max(20).optional(),
  category: z.string().trim().max(20).optional(),
});

/** 检索调试：给关键词，看召回的分块与相似度分数 */
export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "请求参数不合法" }, { status: 400 });
  }
  const { query: q, k = 6, category } = parsed.data;

  const t0 = Date.now();
  try {
    const hits = await retrieve(q, k, category || undefined);
    return NextResponse.json({
      tookMs: Date.now() - t0,
      results: hits.map((h) => ({
        chunkId: h.chunkId,
        noteId: h.noteId,
        title: h.title,
        category: h.category,
        snippet: h.content,
        score: Number(h.score.toFixed(4)),
      })),
    });
  } catch (e) {
    return NextResponse.json({ error: "检索失败", detail: (e as Error).message }, { status: 502 });
  }
}
