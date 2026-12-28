import { query } from "./db";
import { chat, chatStream } from "./llm";
import { estimateCost } from "./cost";
import { runGuard } from "./guard";
import { buildDiagnoseMessages, buildRewriteMessages, PROMPT_VERSION, type NoteCtx } from "./prompts";
import { retrieve } from "./rag";
import { scanRiskWords } from "./riskWords";
import { DiagnosisSchema, type Citation, type Style, type ToolStep } from "./schemas";
import { env } from "./env";

export type Emit = (event: Record<string, unknown>) => void;

const RELEVANCE_FLOOR = 0.3; // 低于此分数的块不进入引用表
const MAX_REFS = 6;
const MAX_PER_NOTE = 1; // 同一篇笔记只保留得分最高的 1 个块：避免同标题多个编号让模型把摘录归属混淆
const MAX_INLINE_REFS = 6;

type RefEntry = { ref: string; chunkId: number; noteId: number; title: string; content: string; score: number };

function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("模型输出里找不到 JSON 对象");
  return JSON.parse(text.slice(start, end + 1));
}

/** 检索并分配 S1..Sn 引用表 */
async function buildRefTable(draft: string): Promise<RefEntry[]> {
  const hits = await retrieve(draft.slice(0, 200), 8);
  const perNote = new Map<number, number>();
  const picked: RefEntry[] = [];
  for (const h of hits) {
    if (h.score < RELEVANCE_FLOOR) continue;
    const n = perNote.get(h.noteId) ?? 0;
    if (n >= MAX_PER_NOTE) continue;
    perNote.set(h.noteId, n + 1);
    picked.push({
      ref: `S${picked.length + 1}`,
      chunkId: h.chunkId,
      noteId: h.noteId,
      title: h.title,
      content: h.content,
      score: h.score,
    });
    if (picked.length >= MAX_REFS) break;
  }
  return picked;
}

function keepValidRefs(refs: string[], valid: Set<string>): string[] {
  return [...new Set(refs.filter((r) => valid.has(r)))];
}

/**
 * D2 固定管线：检索 → 违禁词 → 诊断 → 改写(流式) → 后校验 → 落库 → done
 * D3 会在这里插入规划阶段（工具循环），其余阶段不变。
 */
export async function runPipeline(args: {
  runId: number;
  draft: string;
  style: Style;
  emit: Emit;
  startedAt: number;
  signal: AbortSignal;
}): Promise<void> {
  const { runId, draft, style, emit, startedAt, signal } = args;

  let model = env.llmModel;
  let promptTokens = 0;
  let completionTokens = 0;
  let degraded = false;
  let partial = false;
  let diagnosis: ReturnType<typeof DiagnosisSchema.parse> | null = null;
  let rewriteMd = "";
  let refTable: RefEntry[] = [];
  const steps: ToolStep[] = [];
  let stepSeq = 0;

  const beginStep = (phase: ToolStep["phase"], label: string) => {
    const index = ++stepSeq;
    const t0 = Date.now();
    emit({ type: "step", index, phase, label, status: "start" });
    return { index, phase, label, t0 };
  };
  const endStep = (
    s: { index: number; phase: ToolStep["phase"]; label: string; t0: number },
    summary: string,
    tokens?: { prompt: number; completion: number },
  ) => {
    const ms = Date.now() - s.t0;
    steps.push({ index: s.index, phase: s.phase, label: s.label, status: "done", summary, ms, tokens });
    emit({ type: "step", index: s.index, phase: s.phase, label: s.label, status: "done", summary, ms, tokens });
  };

  emit({ type: "meta", runId, model });
  console.log(JSON.stringify({ runId, event: "meta", model, ts: Date.now() }));

  // ── 1. 检索 ──────────────────────────────────────────────
  let s = beginStep("tool", "检索笔记库（向量召回）");
  try {
    refTable = await buildRefTable(draft);
    endStep(s, refTable.length ? `命中 ${refTable.length} 块（${refTable[0].ref}–${refTable[refTable.length - 1].ref}）` : "没有足够相关的笔记，改写不带引用");
  } catch (e) {
    endStep(s, `检索失败：${(e as Error).message.slice(0, 40)}`);
    // 检索失败不阻断，改写仍可进行（无引用）
  }

  // ── 2. 违禁词初扫（草稿）────────────────────────────────
  s = beginStep("guard", "扫描草稿中的极限词");
  const draftRisk = scanRiskWords(draft);
  endStep(s, draftRisk.length ? `命中 ${draftRisk.length} 处：${[...new Set(draftRisk.map((h) => h.word))].slice(0, 6).join("、")}` : "未命中");

  // ── 3. 诊断（JSON）──────────────────────────────────────
  const noteCtx: NoteCtx[] = refTable.map((r) => ({ ref: r.ref, title: r.title, content: r.content }));
  s = beginStep("diagnose", "五维诊断（结构化 JSON）");
  if (refTable.length === 0) {
    degraded = true;
  }
  {
    const validRefs = new Set(refTable.map((r) => r.ref));
    let diagErr = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const msgs = buildDiagnoseMessages({ draft, style, notes: noteCtx, riskWords: draftRisk.map((h) => h.word) });
        if (attempt > 0) {
          msgs.push({ role: "assistant", content: "（上一次输出不合法）" });
          msgs.push({ role: "user", content: `上一次输出未通过校验：${diagErr}。请重新只输出一个合法 JSON，不要 markdown 代码块。` });
        }
        const res = await chat(msgs, { json: true, thinking: false, temperature: 0.2, maxTokens: 900, signal });
        promptTokens += res.usage.promptTokens;
        completionTokens += res.usage.completionTokens;
        model = res.model || model;

        const raw = extractJson(res.content) as Record<string, unknown>;
        const parsed = DiagnosisSchema.safeParse(raw);
        if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `${i.path.join(".")}:${i.message}`).join("; "));

        const d = parsed.data;
        // 服务端复算总分 + 过滤非法引用编号
        d.overall = Number((d.dimensions.reduce((sum, x) => sum + x.score, 0) / 5).toFixed(1));
        d.dimensions = d.dimensions.map((x) => ({ ...x, refs: keepValidRefs(x.refs, validRefs) }));
        d.issues = d.issues.map((x) => ({ ...x, refs: keepValidRefs(x.refs, validRefs) }));
        diagnosis = d;
        break;
      } catch (e) {
        diagErr = (e as Error).message.slice(0, 160);
      }
    }
    if (diagnosis) {
      endStep(s, `总分 ${diagnosis.overall} / 5 · ${diagnosis.issues.length} 个问题`, { prompt: promptTokens, completion: completionTokens });
      emit({ type: "diagnosis", data: diagnosis });
      console.log(JSON.stringify({ runId, event: "diagnosis", overall: diagnosis.overall, ts: Date.now() }));
    } else {
      degraded = true;
      endStep(s, `诊断两次校验均失败，已跳过（${diagErr.slice(0, 60)}）`);
      console.log(JSON.stringify({ runId, event: "diagnose_failed", err: diagErr, ts: Date.now() }));
    }
  }

  // ── 4. 改写（流式）──────────────────────────────────────
  s = beginStep("rewrite", "流式生成改写");
  {
    const msgs = buildRewriteMessages({
      draft,
      style,
      notes: noteCtx,
      diagnosis,
      summaryNote: diagnosis ? "" : "注意：本次没有诊断结论，请按风格要点直接改写。",
    });
    try {
      for await (const ev of chatStream(msgs, { temperature: 0.7, maxTokens: 1600, thinking: false, signal })) {
        if (ev.type === "delta") {
          rewriteMd += ev.text;
          emit({ type: "token", text: ev.text });
        } else if (ev.type === "usage") {
          promptTokens += ev.usage.promptTokens;
          completionTokens += ev.usage.completionTokens;
        }
      }
    } catch (e) {
      // 流中断：保留已生成部分
      if (rewriteMd.trim().length > 0) {
        partial = true;
        degraded = true;
        console.log(JSON.stringify({ runId, event: "rewrite_partial", err: (e as Error).message.slice(0, 120), ts: Date.now() }));
      } else {
        await query("update runs set status='failed', error=$2, latency_ms=$3 where id=$1", [runId, (e as Error).message.slice(0, 300), Date.now() - startedAt]);
        emit({ type: "error", code: "UPSTREAM_ERROR", message: "改写生成失败，请稍后重试", partial: false });
        return;
      }
    }
    endStep(s, rewriteMd ? `生成 ${rewriteMd.length} 字${partial ? "（流中断，保留已生成部分）" : ""}` : "未生成内容");
  }

  // ── 5. 后校验 ───────────────────────────────────────────
  const chunkMap = new Map(refTable.map((r) => [r.ref, { title: r.title, content: r.content }]));
  s = beginStep("guard", "后校验：格式 / 引用 / 极限词");
  const guard = runGuard(rewriteMd, chunkMap, { maxInlineRefs: MAX_INLINE_REFS });
  // 极限词只扫模型自己写的部分（标题/正文/标签），「引用来源」是原文摘录，不当作改写内容判定
  const rewriteOwnText = rewriteMd.split(/^##\s+引用来源/m)[0];
  const rewriteRisk = scanRiskWords(rewriteOwnText);
  const scopeWords: Record<string, { word: string; inDraft: boolean; inRewrite: boolean }> = {};
  for (const h of draftRisk) scopeWords[h.word] = { word: h.word, inDraft: true, inRewrite: false };
  for (const h of rewriteRisk) scopeWords[h.word] = { word: h.word, inDraft: Boolean(scopeWords[h.word]?.inDraft), inRewrite: true };
  const riskHits = Object.values(scopeWords);
  const guardWarnings = [...guard.warnings, ...(rewriteRisk.length ? [`改写中仍出现极限词：${[...new Set(rewriteRisk.map((h) => h.word))].join("、")}`] : [])];
  endStep(s, guardWarnings.length ? `${guardWarnings.length} 条提示` : "全部通过");

  // ── 6. 落库 ─────────────────────────────────────────────
  const latencyMs = Date.now() - startedAt;
  const costCny = estimateCost(promptTokens, completionTokens);
  const citations: Citation[] = refTable.map((r) => ({
    ref: r.ref,
    chunkId: r.chunkId,
    noteId: r.noteId,
    title: r.title,
    excerpt: r.content.slice(0, 80),
    score: Number(r.score.toFixed(4)),
  }));
  const status = partial ? "degraded" : "done";
  const formatPass = guard.formatPass && rewriteRisk.length === 0;

  await query(
    `update runs
        set status=$2, steps=$3, diagnosis=$4, rewrite_md=$5, citations=$6, risk_hits=$7,
            degraded=$8, model=$9, prompt_tokens=$10, completion_tokens=$11, cost_cny=$12,
            latency_ms=$13, error=$14, guard_warnings=$15, format_pass=$16
      where id=$1`,
    [
      runId,
      status,
      JSON.stringify(steps),
      diagnosis ? JSON.stringify(diagnosis) : null,
      rewriteMd,
      JSON.stringify(citations),
      JSON.stringify(riskHits),
      degraded,
      `${model} · ${PROMPT_VERSION}`,
      promptTokens,
      completionTokens,
      costCny,
      latencyMs,
      partial ? "rewrite stream interrupted" : null,
      JSON.stringify(guardWarnings),
      formatPass,
    ],
  );

  emit({
    type: "done",
    runId,
    citations,
    usage: { promptTokens, completionTokens, costCny },
    latencyMs,
    degraded,
    partial,
    riskHits,
    guardWarnings,
    formatPass,
    status,
  });
  console.log(JSON.stringify({ runId, event: "done", latencyMs, degraded, tokens: promptTokens + completionTokens, ts: Date.now() }));
}
