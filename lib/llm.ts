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
  /** 期望模型输出 JSON（prompt 里仍要写清 schema） */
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

/** 模型尝试顺序：指定模型 → 默认模型 → 备用模型（去重） */
function modelChain(preferred?: string): string[] {
  const list = [preferred, env.llmModel, ...env.fallbackModels].filter((m): m is string => Boolean(m));
  return [...new Set(list)];
}

async function errorOf(res: Response): Promise<LlmError> {
  const text = await res.text().catch(() => "");
  return new LlmError(`LLM ${res.status}: ${text.slice(0, 300)}`, res.status);
}

/**
 * 带「换模型」的请求：
 * - 429（限流，含免费模型低 RPM）→ 立刻换下一个模型；
 * - 5xx / 网络错误 → 同一模型重试 1 次再换；
 * - 4xx（参数错）→ 直接抛；
 * - 已 abort → 直接抛。
 */
async function postChat(
  build: (model: string) => Record<string, unknown>,
  signal?: AbortSignal,
  timeoutMs = 20_000,
): Promise<{ res: Response; model: string }> {
  let lastErr: unknown = new Error("没有可用模型");
  for (const model of modelChain()) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const timeoutSignal = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : null;
      const sig = timeoutSignal ? (signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal) : signal;
      try {
        const res = await fetch(`${base()}/chat/completions`, {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify(build(model)),
          signal: sig,
        });
        if (res.ok) return { res, model };
        const err = await errorOf(res);
        lastErr = err;
        if (err.status === 429) break; // 换模型
        if (err.status && err.status < 500) throw err;
        if (attempt === 1) break;
        await sleep(600);
      } catch (e) {
        if (signal?.aborted) throw e; // 外部取消（整体超时/客户端断开）
        if (timeoutSignal?.aborted) {
          lastErr = new LlmError(`模型 ${model} 响应超过 ${Math.round(timeoutMs / 1000)}s`, 504);
          break; // 这个模型太慢，换下一个
        }
        if (e instanceof LlmError && e.status && e.status < 500 && e.status !== 429) throw e;
        lastErr = e;
        if (e instanceof LlmError && e.status === 429) break;
        if (attempt === 1) break;
        await sleep(600);
      }
    }
  }
  throw lastErr;
}

/** 向量化（批量接口），429/5xx 重试 2 次 */
export async function embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
  if (texts.length === 0) return [];
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 8) {
    const batch = texts.slice(i, i + 8);
    const vectors = await (async () => {
      let lastErr: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await fetch(`${base()}/embeddings`, {
            method: "POST",
            headers: authHeaders(),
            body: JSON.stringify({ model: env.embedModel, input: batch }),
            signal,
          });
          if (!res.ok) throw await errorOf(res);
          const data = (await res.json()) as { data: { index: number; embedding: number[] }[] };
          return [...data.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
        } catch (e) {
          lastErr = e;
          const status = e instanceof LlmError ? (e.status ?? 0) : 0;
          const retriable = status === 429 || status >= 500 || status === 0;
          if (!retriable || attempt === 2 || signal?.aborted) throw e;
          await sleep(700 * 2 ** attempt);
        }
      }
      throw lastErr;
    })();

    for (const v of vectors) {
      if (v.length !== env.embedDim) {
        throw new LlmError(
          `embedding 维度不符：期望 ${env.embedDim}，实际 ${v.length}（换模型要同时改 EMBED_DIM 并重建索引）`,
        );
      }
      out.push(v);
    }
  }
  return out;
}

/** 非流式对话，返回文本 + token 用量 + 实际使用的模型 */
export async function chat(
  messages: ChatMessage[],
  opts: ChatOptions = {},
): Promise<{ content: string; usage: Usage; model: string }> {
  const { res } = await postChat((model) => {
    const body: Record<string, unknown> = {
      model,
      messages,
      temperature: opts.temperature ?? 0.3,
      max_tokens: opts.maxTokens ?? 1200,
      stream: false,
    };
    if (opts.json) body.response_format = { type: "json_object" };
    if (opts.thinking === false) body.enable_thinking = false;
    return body;
  }, opts.signal);

  const data = (await res.json()) as {
    model: string;
    choices: { message: { content: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };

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

/** 流式对话：逐 delta 产出，最后带 usage；遇到 429 会自动换模型重新开始流 */
export async function* chatStream(
  messages: ChatMessage[],
  opts: ChatOptions = {},
): AsyncGenerator<StreamEvent> {
  const { res } = await postChat(
    (model) => {
      const body: Record<string, unknown> = {
        model,
        messages,
        temperature: opts.temperature ?? 0.7,
        max_tokens: opts.maxTokens ?? 1600,
        stream: true,
        stream_options: { include_usage: true },
      };
      if (opts.thinking === false) body.enable_thinking = false;
      return body;
    },
    opts.signal,
    0, // 流式不设单次请求超时，交给整条流水线的总超时控制
  );

  if (!res.body) throw new LlmError("上游没有返回流");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  // 部分上游（如 DeepSeek）会在每个 chunk 里重复下发累计 usage，这里只保留最后一次，循环结束再上报一次
  let lastUsage: Usage | null = null;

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
      if (payload === "[DONE]") {
        if (lastUsage) yield { type: "usage", usage: lastUsage };
        return;
      }
      try {
        const json = JSON.parse(payload) as {
          choices?: { delta?: { content?: string } }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        const delta = json.choices?.[0]?.delta?.content;
        if (delta) yield { type: "delta", text: delta };
        if (json.usage) {
          lastUsage = {
            promptTokens: json.usage.prompt_tokens ?? 0,
            completionTokens: json.usage.completion_tokens ?? 0,
          };
        }
      } catch {
        // 上游偶尔发心跳/非 JSON 行，忽略
      }
    }
  }
  if (lastUsage) yield { type: "usage", usage: lastUsage };
}
