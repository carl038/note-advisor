/** 极限词 / 功效承诺词表（广告法常见雷区）。命中只提示、不静默改用户原文。 */

type Rule = { word: string; re: RegExp };

const RULES: Rule[] = [
  { word: "最(极限词)", re: /最(好|佳|强|便宜|有效|火|全|大|高|低|优|牛|棒|先进|安全)/g },
  { word: "第一", re: /(?:排名|销量|口碑|人气|全网|全国|行业|业内|世界|中国|实力)第一|第一名|第一品牌/g },
  { word: "顶级", re: /顶级/g },
  { word: "绝对", re: /绝对/g },
  { word: "100%", re: /100\s*%/g },
  { word: "国家级", re: /国家级/g },
  { word: "世界级", re: /世界级/g },
  { word: "唯一", re: /唯一/g },
  { word: "首选", re: /首选/g },
  { word: "万能", re: /万能/g },
  { word: "永久", re: /永久/g },
  { word: "根治", re: /根治/g },
  { word: "彻底解决", re: /彻底(解决|祛除|消除|治愈)/g },
  { word: "零风险", re: /零风险|无风险/g },
  { word: "无副作用", re: /无副作用|零副作用/g },
  { word: "包治", re: /包治|药到病除/g },
  { word: "秒变", re: /秒变|立刻见效|立竿见影|快速见效/g },
  { word: "纯天然", re: /纯天然|零添加|无添加/g },
  { word: "史上最", re: /史上最|全网最低/g },
  { word: "销量第一", re: /销量第一|全网销量/g },
  { word: "独一无二", re: /独一无二|绝无仅有/g },
  { word: "医美级", re: /医美级|院线级/g },
  { word: "特效/神效", re: /特效|神效|奇效/g },
  { word: "祛斑祛痘", re: /祛斑|祛痘|去皱|美白针/g },
  { word: "抗炎杀菌", re: /杀菌|消炎|抗炎/g },
  { word: "治疗", re: /治疗|治愈|疗效/g },
];

export type RiskHit = { word: string; index: number; snippet: string };

/** 扫描文本中的极限词，返回命中的词与位置 */
export function scanRiskWords(text: string): RiskHit[] {
  const hits: RiskHit[] = [];
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rule.re.exec(text)) !== null) {
      const index = m.index;
      hits.push({
        word: m[0],
        index,
        snippet: text.slice(Math.max(0, index - 8), Math.min(text.length, index + m[0].length + 8)).replace(/\n/g, " "),
      });
      if (m[0].length === 0) rule.re.lastIndex++;
    }
  }
  return hits.sort((a, b) => a.index - b.index).slice(0, 30);
}

/** 合并多份命中并去重（按 位置+词） */
export function mergeHits(...lists: RiskHit[][]): RiskHit[] {
  const seen = new Set<string>();
  const out: RiskHit[] = [];
  for (const list of lists) {
    for (const h of list) {
      const k = `${h.index}:${h.word}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(h);
    }
  }
  return out.slice(0, 40);
}
