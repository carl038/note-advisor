"use client";

import type { Citation } from "@/lib/schemas";

function CiteChip({ refId, citation, resolved }: { refId: string; citation?: Citation; resolved: boolean }) {
  // 流式阶段引用表还没随 done 事件到达：先做中性占位，结束后仍找不到才标红表示非法编号
  const tone = citation
    ? "bg-[#ff2e4d]/10 text-[#ff2e4d]"
    : resolved
      ? "bg-red-100 text-red-700 line-through"
      : "bg-stone-100 text-stone-500";
  return (
    <span tabIndex={0} className="group relative inline-block align-super leading-none outline-none">
      <span className={`mx-0.5 cursor-help rounded px-1 py-px text-[10px] font-semibold ${tone}`}>
        {refId}
      </span>
      {citation && (
        <span className="pointer-events-none absolute bottom-full left-1/2 z-40 mb-1.5 hidden w-64 -translate-x-1/2 rounded-xl bg-stone-900 p-3 text-left text-[11px] font-normal leading-relaxed text-white shadow-xl group-hover:block group-focus-within:block">
          <span className="block font-semibold text-white">{citation.title}</span>
          <span className="mt-1 block text-stone-300">{citation.excerpt}…</span>
          <span className="mt-1.5 block text-[10px] text-stone-400">相似度 {(citation.score * 100).toFixed(0)} · 来自你的笔记库</span>
        </span>
      )}
    </span>
  );
}

function renderInline(text: string, citeMap: Map<string, Citation>, resolved: boolean) {
  const parts = text.split(/(\[S\d+\]|\*\*[^*]+\*\*|#[^\s#]+)/g).filter((s) => s.length > 0);
  return parts.map((p, i) => {
    const ref = p.match(/^\[(S\d+)\]$/);
    if (ref) return <CiteChip key={i} refId={ref[1]} citation={citeMap.get(ref[1])} resolved={resolved} />;
    if (/^\*\*[^*]+\*\*$/.test(p)) {
      return (
        <strong key={i} className="font-semibold text-stone-900">
          {p.slice(2, -2)}
        </strong>
      );
    }
    if (/^#[^\s#]+$/.test(p)) {
      return (
        <span key={i} className="mr-1 inline-block rounded-md bg-stone-100 px-1.5 py-0.5 text-xs text-stone-600">
          {p}
        </span>
      );
    }
    return <span key={i}>{p}</span>;
  });
}

/** 轻量 Markdown 渲染：只支持我们固定模板用到的语法（## 小节 / 有序列表 / 无序列表 / **加粗** / [Sn] / #标签） */
export function RewriteView({ md, citations, resolved = true }: { md: string; citations: Citation[]; resolved?: boolean }) {
  const citeMap = new Map(citations.map((c) => [c.ref, c]));
  const lines = md.split("\n");
  const out: React.ReactNode[] = [];

  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    if (!line.trim()) return;

    if (line.startsWith("## ")) {
      out.push(
        <h3 key={i} className="mt-5 mb-2 flex items-center gap-1.5 text-sm font-semibold text-stone-900 first:mt-0">
          <span className="inline-block h-3.5 w-1 rounded-full bg-[#ff2e4d]" />
          {line.slice(3)}
        </h3>,
      );
      return;
    }
    if (/^\d+[.、)]\s+/.test(line)) {
      out.push(
        <div key={i} className="flex gap-2 py-0.5 pl-1 text-sm leading-relaxed">
          <span className="tnum mt-px shrink-0 font-semibold text-stone-400">{line.match(/^\d+/)![0]}.</span>
          <p className="min-w-0">{renderInline(line.replace(/^\d+[.、)]\s+/, ""), citeMap, resolved)}</p>
        </div>,
      );
      return;
    }
    if (/^[-*]\s+/.test(line)) {
      out.push(
        <div key={i} className="flex gap-2 py-0.5 pl-1 text-sm leading-relaxed">
          <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-stone-400" />
          <p className="min-w-0">{renderInline(line.replace(/^[-*]\s+/, ""), citeMap, resolved)}</p>
        </div>,
      );
      return;
    }
    out.push(
      <p key={i} className="py-0.5 text-sm leading-7 text-stone-700">
        {renderInline(line, citeMap, resolved)}
      </p>,
    );
  });

  return <div className="space-y-0.5">{out}</div>;
}
