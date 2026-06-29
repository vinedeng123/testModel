/**
 * 共享 provider 工厂。所有 demo 都从这拿 LLM。
 *
 * 通过环境变量切换：
 *   DEMO_PROVIDER=deepseek | minimax | ollama
 *
 * 兼容协议说明：
 *   DeepSeek / MiniMax 都提供 OpenAI 兼容接口，因此走 ChatOpenAI + 改 baseURL。
 *   ⚠️ 注意 OpenAI SDK v5+ 在自定义 baseURL 时，有「Authorization 头被吃掉」的坑，
 *      所以 deepseek/minimax 这两条路径都显式传 defaultHeaders 把 Bearer 重新注入。
 */

import "dotenv/config";
import { ChatOpenAI } from "@langchain/openai";
import { ChatOllama } from "@langchain/ollama";

export type SupportedProvider = "deepseek" | "minimax" | "ollama";

function pickProvider(): SupportedProvider {
  const env = (process.env.DEMO_PROVIDER ?? "deepseek").toLowerCase();
  if (env === "deepseek" || env === "minimax" || env === "ollama") return env;
  return "deepseek";
}

function debugEnvLoaded() {
  if (process.env.LC_DEBUG_ENV === "1") {
    console.log("[provider] DEMO_PROVIDER =", process.env.DEMO_PROVIDER);
    console.log(
      "[provider] DEEPSEEK_API_KEY set?",
      Boolean(process.env.DEEPSEEK_API_KEY),
      "len=",
      (process.env.DEEPSEEK_API_KEY ?? "").length,
    );
    console.log(
      "[provider] MINIMAX_API_KEY set?",
      Boolean(process.env.MINIMAX_API_KEY),
      "len=",
      (process.env.MINIMAX_API_KEY ?? "").length,
    );
  }
}

export function makeLLM(opts: { temperature?: number } = {}) {
  const provider = pickProvider();
  const temperature = opts.temperature ?? 0;

  debugEnvLoaded();

  if (provider === "ollama") {
    return {
      provider,
      llm: new ChatOllama({
        model: process.env.OLLAMA_MODEL ?? "llama3.2",
        baseUrl: process.env.OLLAMA_BASE_URL ?? "http://localhost:11434",
      }),
    };
  }

  // ============ DeepSeek / MiniMax：OpenAI 兼容协议 ============
  //
  // ⚠️ 这里不调 ChatOpenAI 默认构造，改走「先把 Authorization 头重新塞回去」。
  // 因为 OpenAI SDK v5 在自定义 baseURL 时，对 Bearer 头处理与官方域不同。
  //
  // LangChain ChatOpenAI 暴露的参数：
  //   - apiKey
  //   - configuration: { baseURL, defaultHeaders }
  //   - model
  //
  // 我们把 `defaultHeaders` 显式带上 `Authorization: Bearer <key>`，
  // 同时给 `apiKey` 留空（避免 SDK 内部再加一遍后被处理掉）。

  if (provider === "deepseek") {
    const key = process.env.DEEPSEEK_API_KEY ?? "";
    if (!key) {
      throw new Error(
        "DEEPSEEK_API_KEY 为空。检查 .env 或 `set DEEPSEEK_API_KEY=xxx` 之后再跑。",
      );
    }
    const model = process.env.DEEPSEEK_MODEL ?? "deepseek-chat";
    if (/reason/i.test(model)) {
      console.warn(
        `[provider] ⚠️ ${model} 是 reasoning 模式，不支持 tool_choice/function calling。`,
      );
      console.warn(
        "[provider]    用到工具的 demo (02/03/05/06) 会 400。建议改用 deepseek-chat。",
      );
    }
    return {
      provider,
      llm: new ChatOpenAI({
        model,
        temperature,
        apiKey: key,
        configuration: {
          baseURL: process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com",
          defaultHeaders: {
            Authorization: `Bearer ${key}`,
            "x-api-key": key, // 双保险
          },
        },
      }),
    };
  }

  // minimax
  const key = process.env.MINIMAX_API_KEY ?? "";
  if (!key) {
    throw new Error(
      "MINIMAX_API_KEY 为空。检查 .env 或 `set MINIMAX_API_KEY=xxx` 之后再跑。",
    );
  }
  return {
    provider,
    llm: new ChatOpenAI({
      model: process.env.MINIMAX_MODEL ?? "MiniMax-Text-01",
      temperature,
      apiKey: key,
      configuration: {
        baseURL: process.env.MINIMAX_BASE_URL ?? "https://api.minimaxi.com/v1",
        defaultHeaders: {
          Authorization: `Bearer ${key}`,
        },
      },
    }),
  };
}
