"use client";

import { useCallback, useEffect, useState } from "react";

type Note = {
  id: number;
  title: string;
  category: string;
  tags: string[];
  status: string;
  chunkCount: number;
  createdAt: string;
};

type NoteDetail = Note & { body: string };
type Chunk = { id: number; idx: number; content: string };

type Hit = {
  chunkId: number;
  noteId: number;
  title: string;
  category: string;
  snippet: string;
  score: number;
};

const CATEGORIES = ["彩妆", "护肤", "穿搭", "美食", "探店", "家居", "学习", "职场", "旅行", "好物", "效率", "自媒体", "摄影", "其他"];

export default function NotesPage() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);

  // 检索试炼
  const [q, setQ] = useState("油皮 粉底 持妆");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [tookMs, setTookMs] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // 新增
  const [openForm, setOpenForm] = useState(false);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("彩妆");
  const [tags, setTags] = useState("");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);

  // 查看原文弹层
  const [viewId, setViewId] = useState<number | null>(null);
  const [detail, setDetail] = useState<{ note: NoteDetail; chunks: Chunk[] } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailErr, setDetailErr] = useState<string | null>(null);

  const loadNotes = useCallback(async () => {
    const res = await fetch("/api/notes");
    const data = await res.json();
    setNotes(data.notes ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  const openDetail = useCallback(async (id: number) => {
    setViewId(id);
    setDetail(null);
    setDetailErr(null);
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/notes/${id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "加载笔记失败");
      setDetail({ note: data.note, chunks: data.chunks ?? [] });
    } catch (e) {
      setDetailErr((e as Error).message);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const closeDetail = useCallback(() => {
    setViewId(null);
    setDetail(null);
    setDetailErr(null);
  }, []);

  useEffect(() => {
    if (viewId === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDetail();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewId, closeDetail]);

  async function runSearch(e?: React.FormEvent) {
    e?.preventDefault();
    if (!q.trim() || searching) return;
    setSearching(true);
    setErr(null);
    try {
      const res = await fetch("/api/retrieval/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q.trim(), k: 6 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error + (data.detail ? `：${data.detail}` : ""));
      setHits(data.results);
      setTookMs(data.tookMs);
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setSearching(false);
    }
  }

  async function addNote(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setErr(null);
    try {
      const res = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          body,
          category,
          tags: tags.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error + (data.detail ? `：${data.detail}` : ""));
      setTitle("");
      setTags("");
      setBody("");
      setOpenForm(false);
      await loadNotes();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function removeNote(id: number) {
    if (!confirm("删除这条笔记？它对应的分块也会一起删除。")) return;
    const res = await fetch(`/api/notes/${id}`, { method: "DELETE" });
    if (res.ok) {
      setNotes((prev) => prev.filter((n) => n.id !== id));
      if (viewId === id) closeDetail();
    }
  }

  const totalChunks = notes.reduce((s, n) => s + n.chunkCount, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">笔记库</h1>
          <p className="mt-1 text-sm text-stone-500">
            你自己的爆款笔记素材。每条入库时会自动分块并向量化，工作台的每条建议都要从这里找依据。
          </p>
        </div>
        <div className="flex items-center gap-3 text-sm text-stone-500">
          <span className="tnum rounded-full bg-white px-3 py-1 ring-1 ring-stone-200">
            {notes.length} 条 · {totalChunks} 块
          </span>
          <button
            onClick={() => setOpenForm((v) => !v)}
            className="rounded-full bg-stone-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-stone-700"
          >
            {openForm ? "收起" : "+ 新增笔记"}
          </button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        {/* 左：检索试炼 + 笔记列表 */}
        <section className="space-y-4 lg:col-span-3">
          <form onSubmit={runSearch} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
            <label className="text-xs font-medium uppercase tracking-wide text-stone-400">检索试炼（RAG 召回）</label>
            <div className="mt-2 flex gap-2">
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="输入一个选题或关键词，比如「油皮 粉底 持妆」"
                className="flex-1 rounded-xl border border-stone-200 px-3 py-2 text-sm outline-none focus:border-stone-400"
              />
              <button
                type="submit"
                disabled={searching}
                className="shrink-0 rounded-xl bg-[#ff2e4d] px-4 py-2 text-sm font-medium text-white hover:bg-[#e62544] disabled:opacity-60"
              >
                {searching ? "检索中…" : "检索"}
              </button>
            </div>
            {err && <p className="mt-2 text-sm text-red-600">{err}</p>}

            {hits && (
              <div className="mt-4 space-y-2">
                <p className="text-xs text-stone-400">
                  召回 {hits.length} 块{tookMs !== null ? ` · ${tookMs} ms` : ""}（相似度 = 1 − 余弦距离，越高越相关）
                </p>
                {hits.map((h, i) => (
                  <div key={h.chunkId} className="rounded-xl bg-stone-50 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => openDetail(h.noteId)}
                        className="min-w-0 truncate text-left text-sm font-medium underline-offset-2 hover:underline"
                        title="查看笔记原文"
                      >
                        <span className="mr-1.5 text-stone-400">{i + 1}</span>
                        {h.title}
                      </button>
                      <span className="tnum shrink-0 rounded bg-white px-2 py-0.5 text-xs font-semibold text-[#ff2e4d] ring-1 ring-stone-200">
                        {(h.score * 100).toFixed(1)}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-stone-200">
                      <div className="h-full rounded-full bg-[#ff2e4d]" style={{ width: `${Math.max(4, h.score * 100)}%` }} />
                    </div>
                    <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-stone-600">{h.snippet}</p>
                    <button
                      type="button"
                      onClick={() => openDetail(h.noteId)}
                      className="mt-1.5 text-[11px] text-stone-400 underline-offset-2 hover:text-stone-700 hover:underline"
                    >
                      查看原文
                    </button>
                  </div>
                ))}
              </div>
            )}
          </form>

          {openForm && (
            <form onSubmit={addNote} className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
              <div className="flex gap-2">
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                  minLength={2}
                  placeholder="标题（2–80 字）"
                  className="flex-1 rounded-xl border border-stone-200 px-3 py-2 text-sm outline-none focus:border-stone-400"
                />
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm outline-none focus:border-stone-400"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              <input
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="标签，用空格或逗号分隔（可选）"
                className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm outline-none focus:border-stone-400"
              />
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                required
                minLength={10}
                rows={6}
                placeholder="正文（至少 10 字，建议 150 字以上，会被切成几块）"
                className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm leading-relaxed outline-none focus:border-stone-400"
              />
              <div className="flex items-center justify-between">
                <span className="text-xs text-stone-400">提交后会立即分块 + 向量化，约 1–2 秒</span>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:opacity-60"
                >
                  {saving ? "向量化中…" : "保存并入库"}
                </button>
              </div>
            </form>
          )}
        </section>

        {/* 右：笔记列表 */}
        <section className="lg:col-span-2">
          <div className="rounded-2xl border border-stone-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-stone-100 px-4 py-3">
              <span className="text-xs font-medium uppercase tracking-wide text-stone-400">已入库笔记</span>
              <span className="text-[11px] text-stone-400">点击标题看原文</span>
            </div>
            <div className="max-h-[620px] divide-y divide-stone-100 overflow-y-auto">
              {loading && <p className="p-4 text-sm text-stone-400">加载中…</p>}
              {!loading && notes.length === 0 && (
                <p className="p-4 text-sm text-stone-400">还没有笔记，点右上角「新增笔记」或运行 npm run seed。</p>
              )}
              {notes.map((n) => (
                <div key={n.id} className="group px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openDetail(n.id)}
                      className="text-left text-sm font-medium leading-snug underline-offset-2 hover:underline"
                      title="查看原文"
                    >
                      {n.title}
                    </button>
                    <button
                      onClick={() => removeNote(n.id)}
                      className="shrink-0 text-xs text-stone-300 opacity-0 transition hover:text-red-500 group-hover:opacity-100"
                    >
                      删除
                    </button>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="rounded bg-stone-100 px-1.5 py-0.5 text-stone-500">{n.category}</span>
                    <span className="tnum text-stone-400">{n.chunkCount} 块</span>
                    {n.tags.slice(0, 3).map((t) => (
                      <span key={t} className="text-stone-400">
                        #{t}
                      </span>
                    ))}
                    <button
                      type="button"
                      onClick={() => openDetail(n.id)}
                      className="ml-auto text-stone-400 underline-offset-2 hover:text-stone-700 hover:underline"
                    >
                      查看原文
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {viewId !== null && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-stone-900/40 p-4 sm:p-8"
          onClick={closeDetail}
          role="dialog"
          aria-modal="true"
          aria-label="笔记原文"
        >
          <div
            className="my-auto w-full max-w-2xl rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-stone-100 px-5 py-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold leading-snug">
                  {detailLoading ? "加载中…" : detail?.note.title ?? "笔记原文"}
                </h2>
                {detail && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500">
                    <span className="rounded bg-stone-100 px-1.5 py-0.5">{detail.note.category}</span>
                    <span className="tnum">{detail.note.body.length} 字</span>
                    <span className="tnum">{detail.chunks.length} 块</span>
                    {detail.note.tags.map((t) => (
                      <span key={t} className="text-stone-400">
                        #{t}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={closeDetail}
                className="shrink-0 rounded-lg px-2 py-1 text-sm text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                aria-label="关闭"
              >
                ✕
              </button>
            </div>

            <div className="max-h-[75vh] space-y-5 overflow-y-auto px-5 py-4">
              {detailLoading && <p className="text-sm text-stone-400">正在加载笔记原文…</p>}
              {detailErr && <p className="text-sm text-red-600">{detailErr}</p>}
              {detail && (
                <>
                  <div>
                    <h3 className="text-xs font-medium uppercase tracking-wide text-stone-400">原文</h3>
                    <div className="mt-2 whitespace-pre-wrap rounded-xl bg-stone-50 p-3 text-sm leading-7 text-stone-700">
                      {detail.note.body}
                    </div>
                  </div>
                  <div>
                    <h3 className="text-xs font-medium uppercase tracking-wide text-stone-400">
                      分块结果（{detail.chunks.length} 块，检索与引用校验用的就是这些片段）
                    </h3>
                    <div className="mt-2 space-y-2">
                      {detail.chunks.map((c) => (
                        <div key={c.id} className="rounded-xl border border-stone-200 p-3">
                          <div className="mb-1 flex items-center justify-between text-[11px] text-stone-400">
                            <span className="tnum font-medium text-stone-500">块 #{c.idx + 1}</span>
                            <span className="tnum">{c.content.length} 字</span>
                          </div>
                          <p className="text-xs leading-relaxed text-stone-600">{c.content}</p>
                        </div>
                      ))}
                      {detail.chunks.length === 0 && (
                        <p className="text-xs text-stone-400">这条笔记还没有分块数据。</p>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
