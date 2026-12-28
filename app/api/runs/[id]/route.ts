import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type FullRun = {
  id: number;
  draft: string;
  style: string;
  status: string;
  steps: unknown;
  diagnosis: unknown;
  rewrite_md: string | null;
  citations: unknown;
  risk_hits: unknown;
  guard_warnings: unknown;
  format_pass: boolean | null;
  degraded: boolean;
  model: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  cost_cny: string | number;
  latency_ms: number;
  error: string | null;
  created_at: string;
};

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const runId = Number(id);
  if (!Number.isInteger(runId) || runId <= 0) {
    return NextResponse.json({ error: { code: "BAD_REQUEST", message: "id 不合法" } }, { status: 400 });
  }
  const rows = await query<FullRun>("select * from runs where id = $1", [runId]);
  if (rows.length === 0) {
    return NextResponse.json({ error: { code: "NOT_FOUND", message: "记录不存在" } }, { status: 404 });
  }
  const r = rows[0];
  return NextResponse.json({
    run: {
      id: r.id,
      draft: r.draft,
      style: r.style,
      status: r.status,
      steps: r.steps,
      diagnosis: r.diagnosis,
      rewriteMd: r.rewrite_md ?? "",
      citations: r.citations,
      riskHits: r.risk_hits,
      guardWarnings: r.guard_warnings ?? [],
      formatPass: Boolean(r.format_pass),
      degraded: r.degraded,
      model: r.model,
      promptTokens: r.prompt_tokens,
      completionTokens: r.completion_tokens,
      costCny: Number(r.cost_cny),
      latencyMs: r.latency_ms,
      error: r.error,
      createdAt: r.created_at,
    },
  });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const runId = Number(id);
  if (!Number.isInteger(runId) || runId <= 0) {
    return NextResponse.json({ error: { code: "BAD_REQUEST", message: "id 不合法" } }, { status: 400 });
  }
  const rows = await query<{ id: number }>("delete from runs where id = $1 returning id", [runId]);
  if (rows.length === 0) {
    return NextResponse.json({ error: { code: "NOT_FOUND", message: "记录不存在" } }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
