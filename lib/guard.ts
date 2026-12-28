/**
 * GUARD：改写结果的服务端后校验。
 * 原则：不信任模型的自述，只检查最终 Markdown 文本本身；校验失败不拦截，而是把问题列成 warnings 交给评测与 UI。
 */

const SECTIONS = ["标题备选", "改写正文", "标签", "引用来源"] as const;

export type GuardResult = {
  ok: boolean;
  warnings: string[];
  formatPass: boolean;
  refsUsed: string[];
};

/** 去掉空白与标点，便于做「摘录是否真的在原块里」的比较 */
export function normalizeForMatch(s: string): string {
  return s
    .replace(/[\s\u3000]/g, "")
    .replace(/[，。！？、；：""''（）()《》〈〉【】\[\]…—\-~·.!?,;:"'`*#>]/g, "")
    .toLowerCase();
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

/** 字符二元组 Dice 重合度（0–1）；用于「摘录 vs 原文」的近似匹配 */
export function diceSimilarity(a: string, b: string): number {
  const A = normalizeForMatch(a);
  const B = normalizeForMatch(b);
  if (!A || !B) return 0;
  if (A === B) return 1;
  if (A.includes(B) || B.includes(A)) return 1;
  const ma = bigrams(A);
  const mb = bigrams(B);
  let inter = 0;
  let total = 0;
  for (const [g, n] of ma) {
    total += n;
    inter += Math.min(n, mb.get(g) ?? 0);
  }
  for (const n of mb.values()) total += n;
  return total === 0 ? 0 : (2 * inter) / total;
}

/** 按 "## 标题" 拆出小节 */
export function splitSections(md: string): Record<string, string> {
  const out: Record<string, string> = {};
  const parts = md.split(/^##\s+/m).slice(1);
  for (const p of parts) {
    const nl = p.indexOf("\n");
    const title = (nl === -1 ? p : p.slice(0, nl)).trim();
    out[title] = nl === -1 ? "" : p.slice(nl + 1).trim();
  }
  return out;
}

/** 抽取全文里出现过的 [Sn]（去重、按出现顺序） */
export function extractRefsUsed(md: string): string[] {
  const seen: string[] = [];
  for (const m of md.matchAll(/\[(S\d+)\]/g)) {
    if (!seen.includes(m[1])) seen.push(m[1]);
  }
  return seen;
}

export type CitationLine = { ref: string; title: string; excerpt: string };

/** 解析「引用来源」小节：- [S1] 《标题》：摘录（标题可省略；摘录以冒号后文字为准） */
export function parseCitationLines(md: string): CitationLine[] {
  const sec = splitSections(md)["引用来源"] ?? "";
  const lines: CitationLine[] = [];
  for (const raw of sec.split("\n")) {
    const line = raw.trim().replace(/^[-*]\s*/, "");
    const m = line.match(/^\[(S\d+)\]\s*(.*)$/);
    if (!m) continue;
    let rest = m[2].trim();
    // 去掉「《笔记标题》：」或「<标题>：」前缀
    const titled = rest.match(/^《[^》]*》\s*[:：]?\s*(.*)$/) ?? rest.match(/^<[^>]*>\s*[:：]?\s*(.*)$/);
    if (titled) {
      rest = titled[1].trim();
    } else {
      const idx = rest.search(/[:：]/);
      if (idx >= 0 && idx <= 40) rest = rest.slice(idx + 1).trim();
    }
    rest = rest.replace(/^[「『“"']+/, "").replace(/[」』”"']+$/, "").replace(/[.…]+$/, "").trim();
    if (rest) lines.push({ ref: m[1], title: "", excerpt: rest });
  }
  return lines;
}

export function runGuard(
  md: string,
  chunks: Map<string, { title: string; content: string }>,
  opts: { maxInlineRefs?: number } = {},
): GuardResult {
  const warnings: string[] = [];
  const sec = splitSections(md);

  // 1) 五个二级标题是否齐全
  for (const name of SECTIONS) {
    if (!(name in sec)) warnings.push(`缺少小节：## ${name}`);
  }

  // 2) 标题备选正好 3 条
  const titleSec = sec["标题备选"] ?? "";
  const titleCount = titleSec
    .split("\n")
    .filter((l) => /^\s*\d+[.、)]\s*\S/.test(l)).length;
  if (titleSec && titleCount !== 3) warnings.push(`标题备选应为 3 条，实际 ${titleCount} 条`);

  // 3) 标签 8–10 个
  const tagSec = sec["标签"] ?? "";
  const tags = tagSec.match(/#[^\s#]+/g) ?? [];
  if (tagSec && (tags.length < 8 || tags.length > 10)) warnings.push(`标签应为 8–10 个，实际 ${tags.length} 个`);

  // 4) [Sn] 全部合法且在表中
  const refsUsed = extractRefsUsed(md);
  const invalid = refsUsed.filter((r) => !chunks.has(r));
  if (invalid.length) warnings.push(`引用了不存在的来源编号：${invalid.join("、")}`);

  // 5) 正文中 [Sn] 出现次数 ≤ 6
  const body = sec["改写正文"] ?? "";
  const inlineCount = (body.match(/\[S\d+\]/g) ?? []).length + (titleSec.match(/\[S\d+\]/g) ?? []).length;
  const maxInline = opts.maxInlineRefs ?? 6;
  if (inlineCount > maxInline) warnings.push(`正文与标题中引用共 ${inlineCount} 处，超过 ${maxInline} 处`);

  // 6) 引用来源：每条摘录能对上对应 chunk 原文
  const citeLines = parseCitationLines(md);
  for (const c of citeLines) {
    const chunk = chunks.get(c.ref);
    if (!chunk) {
      warnings.push(`引用来源 ${c.ref} 不在本次引用表内`);
      continue;
    }
    if (diceSimilarity(c.excerpt, chunk.content) < 0.85) {
      warnings.push(`引用来源 ${c.ref} 的摘录与原文对不上：「${c.excerpt.slice(0, 20)}…」`);
    }
  }
  // 正文用了 S 编号但「引用来源」没列；反之列了却没用也要提示
  const bodyAndTitles = body + "\n" + titleSec;
  const usedInBody = extractRefsUsed(bodyAndTitles);
  for (const r of usedInBody) {
    if (chunks.has(r) && !citeLines.some((c) => c.ref === r)) {
      warnings.push(`正文引用了 ${r}，但「引用来源」未列出`);
    }
  }
  for (const c of citeLines) {
    if (chunks.has(c.ref) && !usedInBody.includes(c.ref)) {
      warnings.push(`「引用来源」列出了 ${c.ref}，但正文/标题里没有用它`);
    }
  }

  return { ok: warnings.length === 0, warnings, formatPass: warnings.length === 0, refsUsed };
}
