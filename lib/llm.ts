import { env } from "./env";

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type Usage = { promptTokens: number; completionTokens: number };

export type ChatOptions = {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  /** 要求模型只输出 JSON（prompt 里仍要写清 schema） */
  json?: boolean;
  /** Qwen3 系列默认会思考，置 false 关闭（官方参数 enable_thinking） */
  thinking?: boolean;
  signal?: AbortSignal;
};

export class LlmError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "LlmError";
  }
}

const base = () => env.llmBaseUrl.replace(/\/$/, "");

function authHeaders() {
  return {
    Authorization: `Bearer ${env.llmApiKey}`,
    "Content-Type": "application/json",
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 429 / 5xx / 网络错误重试 2 次（指数退避），其余直接抛 */
async function withRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      const status = e instanceof LlmError ? (e.status ?? 0) : 0;
      const retriable = status === 429 || status >= 500 || status === 0;
      if (!retriable || i === retries) throw e;
      await sleep(600 * 2 ** i);
    }
  }
  throw lastErr;
}

async function errorOf(res: Response): Promise<LlmError> {
  const text = await res.text().catch(() => "");
  return new LlmError(`LLM ${res.status}: ${text.slice(0, 300)}`, res.status);
}

/** 文本向量化，自动按 8 条一批请求 */
export async function embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
  if (texts.length === 0) return [];
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 8) {
    const batch = texts.slice(i, i + 8);
    const vectors = await withRetry(async () => {
      const res = await fetch(`${base()}/embeddings`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ model: env.embedModel, input: batch }),
        signal,
      });
      if (!res.ok) throw await errorOf(res);
      const data = (await res.json()) as { data: { index: number; embedding: number[] }[] };
      // 上游返回顺序不保证，按 index 还原
      return [...data.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
    });
    for (const v of vectors) {
      if (v.length !== env.embedDim) {
        throw new LlmError(`embedding 维度不符：期望 ${env.embedDim}，实际 ${v.length}（换模型要同时改 EMBED_DIM 并重建索引）`);
      }
      out.push(v);
    }
  }
  return out;
}

/** 非流式对话，返回文本 + token 用量 */
export async function chat(
  messages: ChatMessage[],
  opts: ChatOptions = {},
): Promise<{ content: string; usage: Usage; model: string }> {
  const body: Record<string, unknown> = {
    model: opts.model ?? env.llmModel,
    messages,
    temperature: opts.temperature ?? 0.3,
    max_tokens: opts.maxTokens ?? 1200,
    stream: false,
  };
  if (opts.json) body.response_format = { type: "json_object" };
  if (opts.thinking === false) body.enable_thinking = false;

  const data = await withRetry(async () => {
    const res = await fetch(`${base()}/chat/completions`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify(body),
      signal: opts.signal,
    });
    if (!res.ok) throw await errorOf(res);
    return (await res.json()) as {
      model: string;
      choices: { message: { content: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
  });

  return {
    content: data.choices[0]?.message?.content ?? "",
    model: data.model,
    usage: {
      promptTokens: data.usage?.prompt_tokens ?? 0,
      completionTokens: data.usage?.completion_tokens ?? 0,
    },
  };
}

export type StreamEvent = { type: "delta"; text: string } | { type: "usage"; usage: Usage };

/** 流式对话：逐 token 产出 delta，最后一个事件带 usage */
export async function* chatStream(
  messages: ChatMessage[],
  opts: ChatOptions = {},
): AsyncGenerator<StreamEvent> {
  const body: Record<string, unknown> = {
    model: opts.model ?? env.llmModel,
    messages,
    temperature: opts.temperature ?? 0.7,
    max_tokens: opts.maxTokens ?? 1600,
    stream: true,
    stream_options: { include_usage: true },
  };
  if (opts.thinking === false) body.enable_thinking = false;

  const res = await fetch(`${base()}/chat/completions`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  if (!res.ok) throw await errorOf(res);
  if (!res.body) throw new LlmError("上游没有返回流");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let cut: number;
    while ((cut = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, cut).trim();
      buf = buf.slice(cut + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") return;
      try {
        const json = JSON.parse(payload) as {
          choices?: { delta?: { content?: string } }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const delta = json.choices?.[0]?.delta?.content;
        if (delta) yield { type: "delta", text: delta };
        if (json.usage) {
          yield {
            type: "usage",
            usage: {
              promptTokens: json.usage.prompt_tokens ?? 0,
              completionTokens: json.usage.completion_tokens ?? 0,
            },
          };
        }
      } catch {
        // 上游偶尔发心跳/非 JSON 行，忽略
      }
    }
  }
}
