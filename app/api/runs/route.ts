import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RunRow = {
  id: number;
  draft: string;
  style: string;
  status: string;
  degraded: boolean;
  latency_ms: number;
  created_at: string;
  overall: number | null;
};

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const limit = Math.min(Math.max(Number(searchParams.get("limit")) || 20, 1), 50);

  const rows = await query<RunRow>(
    `select id, draft, style, status, degraded, coalesce(latency_ms, 0) as latency_ms, created_at,
            nullif(diagnosis->>'overall', '')::numeric as overall
       from runs
      order by created_at desc
      limit $1`,
    [limit],
  );

  return NextResponse.json({
    runs: rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      style: r.style,
      status: r.status,
      degraded: r.degraded,
      latencyMs: r.latency_ms,
      overall: r.overall === null ? null : Number(r.overall),
      draftPreview: r.draft.slice(0, 30),
    })),
  });
}
