/**
 * 成本估算：按参考单价折算成人民币。
 * 默认用的免费模型实际账单是 0，但简历/评测里要报「如果按付费模型计价大概多少钱」，
 * 所以这里用一组保守的参考单价（元 / 百万 tokens），可用环境变量覆盖。
 */
const PRICE_IN_PER_M = Number(process.env.LLM_PRICE_IN_PER_M ?? 0.5);
const PRICE_OUT_PER_M = Number(process.env.LLM_PRICE_OUT_PER_M ?? 2.0);

export function estimateCost(promptTokens: number, completionTokens: number): number {
  return Number(((promptTokens * PRICE_IN_PER_M + completionTokens * PRICE_OUT_PER_M) / 1_000_000).toFixed(4));
}
