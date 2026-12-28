# D2 测试记录（2026-12-29）

环境：Windows 11 · Node 22.23 · Next.js 16.5.3 · Supabase Postgres 17.12 / pgvector 0.8.2 · 本地 `npm run dev` (3000 端口)
模型：主 `deepseek-ai/DeepSeek-V4.1-Flash`，备用链 `Qwen/Qwen3-8B → Qwen/Qwen3.8-27B`；embedding `BAAI/bge-m3`（1024 维）

## 1. 怎么测的

| 层 | 方法 | 命令/说明 |
|---|---|---|
| 类型与构建 | `tsc --noEmit`、`next build` | 两条都要求 exit 0；构建输出确认 9 条路由全部生成 |
| 端到端 SSE | Python `urllib` 以 `POST /api/agent/run` 建连，逐行读 `data:` 帧，按 `type` 打印 `step / diagnosis / token / done / error`，同时累计耗时、token、引用与告警 | 用 3 篇不同风格草稿 + 粉底主用例重复跑，共 4 轮回归 |
| 参数校验 | 直接用 `POST /api/agent/run` 发非法请求，看 HTTP 状态码 | 过短草稿 / 超长草稿 / 非法风格 / 非 JSON 请求体 |
| 运行记录 | `GET /api/runs?limit=5`、`GET /api/runs/{id}` | 检查 `formatPass / guardWarnings / degraded / latencyMs` 是否落库并返回 |
| 笔记与原文 | `POST /api/notes` 新增 → `GET /api/notes/{id}` 取原文与分块 → `POST /api/retrieval/preview` 检索 → `DELETE /api/notes/{id}` 删除 → 再取应 404 | 同时验证非法 id（400 / 404） |
| 数据核对 | 用 `node --env-file=.env.local --import tsx` 直接查 `runs` 表的 `rewrite_md / citations / risk_hits` | 用于定位引用归属与误报原因 |

## 2. 端到端回归结果（最终版）

| 用例 | 风格 | 总耗时 | 结果 | 告警 | 成本 |
|---|---|---|---|---|---|
| 粉底主用例-1 | 避雷测评 | 8.4s | done / formatPass=true | 无 | ¥0.0038 |
| 穿搭短稿 | 干货教程 | 8.0s | done / formatPass=true | 无 | ¥0.0035 |
| 探店短稿 | 情绪共鸣 | 7.0s | done / formatPass=true | 无 | ¥0.0034 |
| 粉底主用例-2 | 避雷测评 | 7.0s | done / formatPass=true | 无 | ¥0.0037 |

- 每轮耗时：检索 0.6s 左右 → 诊断 3–4s → 流式改写 3–4s → 后校验 <0.1s。
- 风险词：仅原稿命中（最好 / 绝对），改写正文 0 命中（`inRewrite=false`）。
- 引用：正文内 2–3 处 `[Sn]`，与「引用来源」双向对应；摘录与对应 chunk 原文比对通过（bigram ≥ 0.85）。
- 引用表按笔记去重：同一篇笔记只保留得分最高的 1 个块（最多 6 条来源），避免同标题多编号导致摘录串号。

## 3. 参数校验与接口结果

| 检查 | 期望 | 实际 |
|---|---|---|
| 草稿过短（"太短了"） | 400 + 中文错误信息 | 400 `草稿至少 10 个字` |
| 草稿 3001 字 | 413 | 413 |
| 不存在的风格 | 400 | 400 |
| 非 JSON 请求体 | 400 | 400 |
| `GET /api/runs/{id}` | 返回 `formatPass / guardWarnings` | 200，字段齐全 |
| 新增笔记（83 字） | 201 + 自动分块 | 201，1 块 |
| `GET /api/notes/{id}` | 返回 `note.body` + chunks | 200，原文与分块齐全 |
| 检索新笔记 | 首位命中 | 0.702，排第 1 |
| 删除笔记后再查 | 404 | 404 |
| 非法 id（abc / 999999） | 400 / 404 | 400 / 404 |

回归后笔记库回到：20 条 · 41 块；`npm run build` 与 `npx tsc --noEmit` 均 0 error。

## 4. 这轮测试中发现并修掉的问题

1. **诊断 40s 撞 45s 总超时**：Qwen3.8-27B 太慢 → 主模型切到实测 3s 出结果的 DeepSeek-V4.1-Flash，原模型降为兜底。
2. **usage 被重复累加**：流式响应每个 chunk 都带累计 usage，原代码逐块相加导致 79 万 token → 改为只取最后一次 usage，真实约 3100 / 1200。
3. **正文引用超限（9 > 6）**：prompt 改为「标题 0 处、正文 2–3 处」，并明确写完自数一遍；4 轮回归均 ≤3 处。
4. **同标题多编号导致摘录串号**：S2/S3 来自同一篇笔记的两个块，模型把摘录写到另一个编号下 → 引用表按笔记去重（每篇只取最高分 1 块）。
5. **「第一」误报**：`第一，全身颜色…` 属于正常分点，不是广告用语 → 规则收窄为广告语境（排名/销量/第一品牌/第一名等），且「引用来源」摘录不参与改写风险扫描。
6. **引用来源与正文不对应**：guard 增加反向检查（列了来源但正文没用也告警）。
7. **流式阶段引用角标**：done 前显示中性占位，结束后找不到来源才标红。

## 5. 当前已知边界（D3–D5 处理）

- D2 是固定管线（检索 → 风险扫描 → 诊断 → 改写 → 校验），**Agent 工具循环在 D3**。
- 30 条评测集与 `npm run eval` 在 D4；本轮数字是人工回归样本，不是评测报告。
- 格式按规格 §8.5 的 4 个二级标题输出（标题备选 / 改写正文 / 标签 / 引用来源），「发布贴士」未进本轮格式。
