import Link from "next/link";

export default function Home() {
  return (
    <div className="rounded-2xl border border-dashed border-stone-300 bg-white/60 p-8 text-center">
      <h1 className="text-xl font-semibold">工作台即将上线</h1>
      <p className="mt-2 text-sm text-stone-500">
        D2 会在这里放上「贴入草稿 → 五维诊断 → 流式改写」的主界面。
        <br />
        现在先去把笔记库跑起来：
      </p>
      <Link
        href="/notes"
        className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-stone-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-stone-700"
      >
        进入笔记库 · 试检索 →
      </Link>
    </div>
  );
}
