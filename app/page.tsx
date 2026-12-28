import { Workbench } from "@/components/Workbench";

export default function Home() {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">工作台</h1>
        <p className="mt-1 text-sm text-stone-500">
          贴入草稿 → 检索你的爆款笔记（RAG）→ 五维诊断 → 带引用的流式改写。每条建议的 [S1] 都能点开看到原文出处。
        </p>
      </div>
      <Workbench />
    </div>
  );
}
