"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DiagnosisCard, SourceList } from "./DiagnosisCard";
import { RewriteView } from "./RewriteView";
import { STYLES, type Citation, type Diagnosis, type Style } from "@/lib/schemas";

type StepItem = { index: number; phase: string; label: string; status: "start" | "done" | "error"; summary?: string; ms?: number };
type RiskHit = { word: string; inDraft?: boolean; inRewrite?: boolean };
type DoneInfo = {
  runId: number;
  citations: Citation[];
  usage: { promptTokens: number; completionTokens: number; costCny: number };
  latencyMs: number;
  degraded: boolean;
  partial: boolean;
  riskHits: RiskHit[];
  guardWarnings: string[];
  formatPass: boolean;
  status: string;
};
type RunSummary = {
  id: number;
  createdAt: string;
  style: string;
  status: string;
  degraded: boolean;
  latencyMs: number;
  overall: number | null;
  draftPreview: string;
};

const SAMPLE_DRAFT = `姐妹们！这款粉底液真的是我用过最好用的！持妆12小时完全不会脱妆，绝对是我今年买过最值的底妆。第一，它上脸很轻薄不闷痘；第二，遮瑕力超强，痘印一遍就盖住；第三，控油效果也特别厉害，T区到下午都不怎么出油。我用了半个月，感觉整个人的气质都不一样了，黄皮姐妹闭眼入，不买真的会后悔！`;

const PHASE_ICON: Record<string, string> = { tool: "🔍", guard: "🛡", diagnose: "🩺", rewrite: "✍" };

export function Workbench() {
  const [draft, setDraft] = useState(SAMPLE_DRAFT);
  const [style, setStyle] = useState<Style>("避雷测评");
  const [running, setRunning] = useState(false);
  const [steps, setSteps] = useState<StepItem[]>([]);
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null>(null);
  const [diagPending, setDiagPending] = useState(false);
  const [md, setMd] = useState("");
  const [citations, setCitations] = useState<Citation[]>([]);
  const [done, setDone] = useState<DoneInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [viewingRunId, setViewingRunId] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const startedAtRef = useRef(0);
  const rewriteAnchor = useRef<HTMLDivElement | null>(null);

  const loadRuns = useCallback(async () => {
    try {
      const res = await fetch("/api/runs?limit=20");
      if (!res.ok) return;
      const data = await res.json();
      setRuns(data.runs ?? []);
    } catch {
      /* 历史加载失败不影响主流程 */
    }
  }, []);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setElapsed(Date.now() - startedAtRef.current), 100);
    return () => clearInterval(t);
  }, [running]);

  async function copyMd() {
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("复制失败，请手动选中改写正文复制");
    }
  }

  function resetResult() {
    setSteps([]);
    setDiagnosis(null);
    setDiagPending(false);
    setMd("");
    setCitations([]);
    setDone(null);
    setError(null);
    setElapsed(0);
    setViewingRunId(null);
  }

  async function startRun() {
    if (running) return;
    if (draft.trim().length < 10) {
      setError("草稿太短了，至少写 10 个字再试。");
      return;
    }
    if (draft.length > 3000) {
      setError("草稿超过 3000 字，请删减后再试。");
      return;
    }
    resetResult();
    setRunning(true);
    startedAtRef.current = Date.now();

    try {
      const res = await fetch("/api/agent/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draft: draft.trim(), style }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error?.message ?? `请求失败（${res.status}）`);
      }
      if (!res.body) throw new Error("浏览器不支持流式响应");

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";

      while (true) {
        const { done: end, value } = await reader.read();
        if (end) break;
        buf += decoder.decode(value, { stream: true });
        let cut: number;
        while ((cut = buf.indexOf("\n\n")) >= 0) {
          const frame = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          const line = frame.split("\n").find((l) => l.startsWith("data:"));
          if (!line) continue; // 心跳 ": ping"
          let ev: Record<string, unknown>;
          try {
            ev = JSON.parse(line.slice(5).trim());
          } catch {
            continue;
          }
          switch (ev.type) {
            case "meta":
              void ev;
              break;
            case "step": {
              const s: StepItem = {
                index: ev.index as number,
                phase: ev.phase as string,
                label: ev.label as string,
                status: ev.status as StepItem["status"],
                summary: ev.summary as string | undefined,
                ms: ev.ms as number | undefined,
              };
              setSteps((prev) => {
                const i = prev.findIndex((x) => x.index === s.index);
                if (i === -1) return [...prev, s];
                const next = [...prev];
                next[i] = s;
                return next;
              });
              if (s.phase === "diagnose") setDiagPending(s.status === "start");
              if (s.phase === "rewrite" && s.status === "start") {
                setDiagPending(false);
                setTimeout(() => rewriteAnchor.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
              }
              break;
            }
            case "diagnosis":
              setDiagnosis(ev.data as Diagnosis);
              setDiagPending(false);
              break;
            case "token":
              setMd((prev) => prev + (ev.text as string));
              break;
            case "done": {
              const d = ev as unknown as DoneInfo;
              setCitations(d.citations ?? []);
              setDone(d);
              setRunning(false);
              void loadRuns();
              break;
            }
            case "error":
              setError((ev.message as string) ?? "生成失败，请重试");
              setRunning(false);
              void loadRuns();
              break;
          }
        }
      }
    } catch (e) {
      setError((e as Error).message || "网络异常，请重试");
    } finally {
      setRunning(false);
      setDiagPending(false);
    }
  }

  async function openRun(id: number) {
    try {
      const res = await fetch(`/api/runs/${id}`);
      if (!res.ok) return;
      const { run } = await res.json();
      setDraft(run.draft);
      setStyle(run.style);
      setDiagnosis(run.diagnosis ?? null);
      setMd(run.rewriteMd ?? "");
      setCitations(run.citations ?? []);
      setSteps(
        ((run.steps ?? []) as { index: number; phase: string; label: string; summary?: string; ms?: number }[]).map((s) => ({
          ...s,
          status: "done" as const,
        })),
      );
      setDone({
        runId: run.id,
        citations: run.citations ?? [],
        usage: { promptTokens: run.promptTokens, completionTokens: run.completionTokens, costCny: run.costCny },
        latencyMs: run.latencyMs,
        degraded: run.degraded,
        partial: run.status === "degraded",
        riskHits: run.riskHits ?? [],
        guardWarnings: (run.guardWarnings ?? []) as string[],
        formatPass: Boolean(run.formatPass),
        status: run.status,
      });
      setViewingRunId(run.id);
      setError(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setError("加载历史记录失败");
    }
  }

  const busy = running;

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* 左栏：输入 + 步骤 + 历史 */}
      <div className="space-y-4 lg:col-span-5">
        <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">贴入你的笔记草稿</h2>
            <button
              type="button"
              onClick={() => setDraft(SAMPLE_DRAFT)}
              className="text-xs text-stone-400 underline-offset-2 hover:text-stone-700 hover:underline"
            >
              填入示例
            </button>
          </div>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={9}
            maxLength={3200}
            placeholder="把你要发的小红书草稿粘到这里（10–3000 字）"
            className="mt-2 w-full resize-y rounded-xl border border-stone-200 p-3 text-sm leading-relaxed outline-none focus:border-stone-400"
          />
          <div className="mt-3 flex flex-wrap gap-1.5">
            {STYLES.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStyle(s)}
                className={`rounded-full px-3 py-1 text-xs transition ${
                  style === s ? "bg-stone-900 text-white" : "bg-stone-100 text-stone-600 hover:bg-stone-200"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
          <div className="mt-4 flex items-center justify-between">
            <span className={`tnum text-xs ${draft.length > 3000 ? "text-red-600" : "text-stone-400"}`}>
              {draft.length} / 3000 字
            </span>
            <button
              type="button"
              onClick={startRun}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-full bg-[#ff2e4d] px-5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-[#e62544] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? (
                <>
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                  正在生成 {(elapsed / 1000).toFixed(1)}s
                </>
              ) : (
                "开始诊断改写"
              )}
            </button>
          </div>
          {error && (
            <div className="mt-3 flex items-start justify-between gap-2 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700">
              <span>{error}</span>
              <button type="button" onClick={startRun} className="shrink-0 font-semibold underline underline-offset-2">
                重试
              </button>
            </div>
          )}
        </section>

        {(steps.length > 0 || running) && (
          <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
            <h2 className="text-sm font-semibold">执行步骤</h2>
            <ol className="mt-3 space-y-2.5">
              {steps.map((s) => (
                <li key={s.index} className="flex items-start gap-2 text-xs">
                  <span className="mt-px w-4 shrink-0 text-center">
                    {s.status === "done" ? (
                      <span className="text-emerald-600">✓</span>
                    ) : (
                      <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-stone-200 border-t-stone-600 align-middle" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-stone-700">
                      <span className="mr-1">{PHASE_ICON[s.phase] ?? "•"}</span>
                      {s.label}
                    </p>
                    {s.status === "done" && (
                      <p className="mt-0.5 text-stone-500">
                        {s.summary}
                        {typeof s.ms === "number" && <span className="tnum ml-1.5 text-stone-400">{s.ms}ms</span>}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}

        <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
          <h2 className="text-sm font-semibold">最近运行</h2>
          {runs.length === 0 ? (
            <p className="mt-2 text-xs text-stone-400">还没有记录，跑一次就会出现在这里。</p>
          ) : (
            <ul className="mt-2 divide-y divide-stone-100">
              {runs.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => openRun(r.id)}
                    className={`flex w-full items-center gap-2 py-2 text-left text-xs hover:bg-stone-50 ${
                      viewingRunId === r.id ? "rounded-lg bg-stone-50 px-1" : ""
                    }`}
                  >
                    <span className="tnum w-8 shrink-0 text-stone-400">#{r.id}</span>
                    <span className="min-w-0 flex-1 truncate text-stone-600">{r.draftPreview}</span>
                    <span className="tnum shrink-0 text-stone-400">{r.overall ?? "—"}</span>
                    <span className="tnum w-11 shrink-0 text-right text-stone-400">{(r.latencyMs / 1000).toFixed(1)}s</span>
                    {r.degraded && <span className="shrink-0 text-amber-600">降级</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* 右栏：诊断 + 改写 + 来源 */}
      <div className="space-y-4 lg:col-span-7">
        {diagPending && !diagnosis && (
          <div className="animate-pulse rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
            <div className="flex gap-4">
              <div className="h-16 w-16 rounded-2xl bg-stone-100" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-2/3 rounded bg-stone-100" />
                <div className="h-2 w-full rounded bg-stone-100" />
                <div className="h-2 w-4/5 rounded bg-stone-100" />
              </div>
            </div>
            <p className="mt-3 text-xs text-stone-400">正在做五维诊断…</p>
          </div>
        )}
        {(diagnosis || done) && <DiagnosisCard diagnosis={diagnosis} />}

        {(md || running) && (
          <section ref={rewriteAnchor} className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">改写结果</h2>
              <div className="flex items-center gap-2">
                {done && (
                  <span className="tnum text-[11px] text-stone-400">
                    {(done.latencyMs / 1000).toFixed(1)}s · {done.usage.promptTokens + done.usage.completionTokens} tokens · ~¥
                    {done.usage.costCny.toFixed(3)}
                  </span>
                )}
                {md && !running && (
                  <>
                    <button
                      type="button"
                      onClick={copyMd}
                      className="rounded-lg border border-stone-200 px-2 py-1 text-xs text-stone-600 transition hover:bg-stone-50"
                    >
                      {copied ? "已复制" : "复制 Markdown"}
                    </button>
                    <button
                      type="button"
                      onClick={startRun}
                      disabled={busy}
                      className="rounded-lg border border-stone-200 px-2 py-1 text-xs text-stone-600 transition hover:bg-stone-50 disabled:opacity-50"
                    >
                      重新生成
                    </button>
                  </>
                )}
              </div>
            </div>
            {md ? (
              <RewriteView md={md} citations={citations} resolved={done !== null} />
            ) : (
              <p className="py-6 text-center text-xs text-stone-400">等待改写输出…</p>
            )}
            {running && md && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-stone-800 align-middle" />}

            {done?.degraded && (
              <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
                本次为降级结果（{done.partial ? "改写流中途断开，已保留生成部分" : "部分阶段未完成"}），内容仅供参考。
              </p>
            )}
            {(done?.guardWarnings?.length ?? 0) > 0 && (
              <div className="mt-4 rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
                <p className="font-semibold">格式/引用后校验提示（{done!.guardWarnings.length}）</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {done!.guardWarnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
            {(done?.riskHits?.length ?? 0) > 0 && (
              <div className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-red-700">
                <p className="font-semibold">合规提醒：命中极限词/功效词</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {done!.riskHits.map((h) => (
                    <span key={h.word} className="rounded bg-white px-1.5 py-0.5 ring-1 ring-red-200">
                      {h.word}
                      {h.inRewrite ? "（改写）" : "（原稿）"}
                    </span>
                  ))}
                </div>
                <p className="mt-1.5 text-red-500">建议换成个人体验式表达（如「在我用过的几款里更…」），避免绝对化承诺。</p>
              </div>
            )}
          </section>
        )}

        {citations.length > 0 && <SourceList citations={citations} />}

        {!running && !md && !diagnosis && !error && (
          <div className="rounded-2xl border border-dashed border-stone-300 bg-white/60 p-8 text-center">
            <p className="text-sm text-stone-500">
              左边贴草稿 → 选风格 → 点<b>开始诊断改写</b>
            </p>
            <p className="mt-1.5 text-xs text-stone-400">会依次出现：步骤条 → 五维诊断卡 → 流式改写（带 [S1] 引用角标）→ 引用来源</p>
          </div>
        )}
      </div>
    </div>
  );
}
