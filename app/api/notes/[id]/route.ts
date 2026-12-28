import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type NoteDetail = {
  id: number;
  title: string;
  body: string;
  category: string;
  tags: string[];
  status: string;
  chunkCount: number;
  createdAt: string;
};

type ChunkRow = {
  id: number;
  idx: number;
  content: string;
};

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** 查看单条笔记原文 + 它被切成的所有分块 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const noteId = parseId(id);
  if (noteId === null) {
    return NextResponse.json({ error: "id 不合法" }, { status: 400 });
  }
  const notes = await query<NoteDetail>(
    `select id, title, body, category, tags, status,
            chunk_count as "chunkCount", created_at as "createdAt"
       from notes where id = $1`,
    [noteId],
  );
  if (notes.length === 0) {
    return NextResponse.json({ error: "笔记不存在" }, { status: 404 });
  }
  const chunks = await query<ChunkRow>(
    "select id, idx, content from chunks where note_id = $1 order by idx asc",
    [noteId],
  );
  return NextResponse.json({ note: notes[0], chunks });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const noteId = parseId(id);
  if (noteId === null) {
    return NextResponse.json({ error: "id 不合法" }, { status: 400 });
  }
  const rows = await query<{ id: number }>("delete from notes where id = $1 returning id", [noteId]);
  if (rows.length === 0) {
    return NextResponse.json({ error: "笔记不存在" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
