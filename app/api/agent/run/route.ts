import { runPipeline } from "@/lib/agent";
import { pool } from "@/lib/db";
import { missingEnv } from "@/lib/env";
import { RunRequestSchema } from "@/lib/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const RUN_TIMEOUT_MS = 45_000;

function fail(code: string, message: string, status: number) {
  return Response.json({ error: { code, message } }, { status });
}

export async function POST(request: Request) {
  const missing = missingEnv();
  if (missing.length) return fail("CONFIG_MISSING", `缺少配置：${missing.join(", ")}`, 503);

  const raw = await request.json().catch(() => null);
  if (raw && typeof raw === "object" && typeof (raw as { draft?: string }).draft === "string") {
    if ((raw as { draft: string }).draft.length > 3000) {
      return fail("TOO_LONG", "草稿超过 3000 字，请删减后再试", 413);
    }
  }
  const parsed = RunRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("BAD_REQUEST", parsed.error.issues[0]?.message ?? "请求参数不合法", 400);
  }
  const { draft, style } = parsed.data;

  // 先落一条 running 记录，后面按阶段更新
  let runId: number;
  try {
    const r = await pool.query<{ id: number }>(
      "insert into runs (draft, style, status) values ($1, $2, 'running') returning id",
      [draft, style],
    );
    runId = r.rows[0].id;
  } catch (e) {
    return fail("DB_UNAVAILABLE", `数据库不可用：${(e as Error).message.slice(0, 80)}`, 503);
  }

  const encoder = new TextEncoder();
  const startedAt = Date.now();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const write = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
        }
      };
      const send = (event: Record<string, unknown>) => write(`data: ${JSON.stringify(event)}\n\n`);

      // 10s 一次注释心跳，防止中间层因空闲断开
      const ping = setInterval(() => write(": ping\n\n"), 10_000);
      // 整条流水线的硬超时，到点 abort 所有上游请求
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(new Error("RUN_TIMEOUT")), RUN_TIMEOUT_MS);

      try {
        await runPipeline({ runId, draft, style, emit: send, startedAt, signal: abort.signal });
      } catch (e) {
        console.error(JSON.stringify({ runId, event: "pipeline_error", err: (e as Error).message, ts: Date.now() }));
        send({
          type: "error",
          code: signalToCode(abort.signal),
          message: "服务开小差了，请稍后重试",
          partial: false,
        });
        await pool
          .query("update runs set status='failed', error=$2, latency_ms=$3 where id=$1", [
            runId,
            (e as Error).message.slice(0, 300),
            Date.now() - startedAt,
          ])
          .catch(() => {});
      } finally {
        clearInterval(ping);
        clearTimeout(timer);
        closed = true;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

function signalToCode(signal: AbortSignal): string {
  return signal.aborted ? "UPSTREAM_TIMEOUT" : "INTERNAL";
}
