import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "笔记参谋 · 创作者 AI 工作台",
  description: "检索你的爆款笔记库，逐条引用、诊断草稿并流式改写。",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen bg-[#faf9f7] text-stone-800 antialiased">
        <header className="sticky top-0 z-20 border-b border-stone-200/80 bg-[#faf9f7]/90 backdrop-blur">
          <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4">
            <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#ff2e4d]" />
              笔记参谋
              <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-normal text-stone-500">note-advisor</span>
            </Link>
            <nav className="flex items-center gap-1 text-sm">
              <Link href="/" className="rounded-lg px-3 py-1.5 text-stone-600 hover:bg-stone-100">
                工作台
              </Link>
              <Link href="/notes" className="rounded-lg px-3 py-1.5 text-stone-600 hover:bg-stone-100">
                笔记库
              </Link>
            </nav>
          </div>
        </header>
        <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
      </body>
    </html>
  );
}
