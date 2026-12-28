"use client";

import type { Citation, Diagnosis } from "@/lib/schemas";

const SEV_STYLE: Record<string, string> = {
  high: "bg-red-50 text-red-600 ring-red-200",
  mid: "bg-amber-50 text-amber-700 ring-amber-200",
  low: "bg-stone-100 text-stone-500 ring-stone-200",
};
const SEV_TEXT: Record<string, string> = { high: "高", mid: "中", low: "低" };

function scoreColor(score: number): string {
  if (score >= 4) return "bg-emerald-500";
  if (score >= 3) return "bg-amber-400";
  return "bg-[#ff2e4d]";
}

export function DiagnosisCard({ diagnosis }: { diagnosis: Diagnosis | null }) {
  if (!diagnosis) {
    return (
      <div className="rounded-2xl border border-dashed border-stone-300 bg-white/60 p-6 text-center text-sm text-stone-400">
        诊断结果会显示在这里（五维评分 + 问题清单）
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
      <div className="flex items-start gap-4">
        <div className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-2xl bg-stone-900 text-white">
          <span className="tnum text-2xl font-semibold leading-none">{diagnosis.overall.toFixed(1)}</span>
          <span className="mt-1 text-[10px] text-stone-400">总分 / 5</span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium leading-relaxed text-stone-800">{diagnosis.oneLiner}</p>
          <div className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
            {diagnosis.dimensions.map((d) => (
              <div key={d.key} title={d.comment}>
                <div className="flex items-baseline justify-between text-xs">
                  <span className="text-stone-600">{d.name}</span>
                  <span className="tnum font-semibold text-stone-800">{d.score}</span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-stone-100">
                  <div className={`h-full rounded-full ${scoreColor(d.score)}`} style={{ width: `${(d.score / 5) * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-4 space-y-2 border-t border-stone-100 pt-4">
        {diagnosis.issues.map((it, i) => (
          <div key={i} className="rounded-xl bg-stone-50 p-3">
            <div className="flex items-center gap-2">
              <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ring-1 ${SEV_STYLE[it.severity]}`}>
                {SEV_TEXT[it.severity]}
              </span>
              <span className="text-sm font-medium text-stone-800">{it.problem}</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-stone-600">
              <span className="text-stone-400">改法：</span>
              {it.suggestion}
              {it.refs.map((r) => (
                <span key={r} className="ml-1 rounded bg-[#ff2e4d]/10 px-1 text-[10px] font-semibold text-[#ff2e4d]">
                  {r}
                </span>
              ))}
            </p>
          </div>
        ))}
      </div>

      {diagnosis.strengths.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {diagnosis.strengths.map((s, i) => (
            <span key={i} className="rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] text-emerald-700">
              ✓ {s}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function SourceList({ citations }: { citations: Citation[] }) {
  if (citations.length === 0) return null;
  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-medium uppercase tracking-wide text-stone-400">引用来源（服务端从笔记库拼装，非模型复述）</p>
      <div className="mt-2 space-y-2">
        {citations.map((c) => (
          <div key={c.ref} className="flex gap-2 text-xs leading-relaxed">
            <span className="mt-px shrink-0 rounded bg-[#ff2e4d]/10 px-1 font-semibold text-[#ff2e4d]">{c.ref}</span>
            <p className="min-w-0 text-stone-600">
              <span className="font-medium text-stone-800">《{c.title}》</span>
              {c.excerpt}…
              <span className="tnum ml-1.5 text-stone-400">{(c.score * 100).toFixed(0)}</span>
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
