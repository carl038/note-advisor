/**
 * 检索调试：npm run peek -- "油皮 粉底 持妆"
 * 只用来人眼检查召回质量，不参与业务流程。
 */
import { retrieve } from "../lib/rag";

async function main() {
  const q = process.argv.slice(2).join(" ").trim();
  if (!q) {
    console.error('用法：npm run peek -- "关键词"');
    process.exit(1);
  }
  const t0 = Date.now();
  const hits = await retrieve(q, 6);
  console.log(`query: ${q}  (${Date.now() - t0} ms, ${hits.length} 条)\n`);
  hits.forEach((h, i) => {
    console.log(`${i + 1}. [${h.score.toFixed(3)}] ${h.title}  (#${h.chunkId} / note ${h.noteId} / ${h.category})`);
    console.log(`   ${h.content.replace(/\n/g, " ").slice(0, 90)}...\n`);
  });
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
