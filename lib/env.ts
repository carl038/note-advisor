/**
 * 环境变量：只在这里读取 process.env，其余模块一律 import { env }
 * 好处：缺配置在启动时就能报出来，而不是在某个请求里莫名其妙 500
 */
function need(name: string): string {
  const v = process.env[name];
  if (!v || !v.trim()) {
    throw new Error(`缺少环境变量 ${name}，请检查 .env.local`);
  }
  return v.trim();
}

function optional(name: string, fallback: string): string {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : fallback;
}

export const env = {
  // 模型服务（OpenAI 兼容）
  llmBaseUrl: optional("LLM_BASE_URL", "https://api.siliconflow.cn/v1"),
  llmApiKey: need("LLM_API_KEY"),
  llmModel: optional("LLM_MODEL", "Qwen/Qwen3-8B"),
  fallbackModels: optional("LLM_FALLBACK_MODELS", "Qwen/Qwen3-8B")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  evalModel: optional("EVAL_MODEL", ""),
  embedModel: optional("EMBED_MODEL", "BAAI/bge-m3"),
  embedDim: Number(optional("EMBED_DIM", "1024")),

  // 数据库：DATABASE_URL 走 6543 连接池（给应用用），DIRECT_URL 走 5432（给建表/seed 用）
  databaseUrl: need("DATABASE_URL"),
  databaseUrlDirect: process.env.DIRECT_URL?.trim() || need("DATABASE_URL"),

  rateLimitPerMin: Number(optional("RATE_LIMIT_PER_MIN", "20")),
} as const;

/** 巡检用：返回缺失的变量名，不抛异常 */
export function missingEnv(): string[] {
  const required = ["LLM_API_KEY", "DATABASE_URL"] as const;
  return required.filter((k) => !process.env[k]?.trim());
}
