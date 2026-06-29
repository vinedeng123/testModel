import { ChatOpenAI } from "@langchain/openai";
import { z } from "zod";
import { config } from 'dotenv'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import * as readline from 'node:readline';
const __dirname = dirname(fileURLToPath(import.meta.url))
config({ path: join(__dirname, './.env') })
// ---------- 1) Provider 配置 ----------
//
// 用 OpenAI 兼容协议的：baseURL + apiKey + model 三件套即可。

interface ProviderConfig {
  baseURL?: string;
  apiKey: string;
  model: string;
}
console.log(process.env.DEEPSEEK_API_KEY);
const PROVIDERS: Record<string, ProviderConfig> = {
  deepseek: {
    baseURL: "https://api.deepseek.com",
    apiKey: process.env.DEEPSEEK_API_KEY ?? "",
    model: process.env.DEEPSEEK_MODEL ?? "deepseek-chat",
  },
  // MiniMax：环境变量读出来，配置在不同地域可能不同
  minimax: {
    baseURL:
      process.env.MINIMAX_BASE_URL ?? "https://api.minimaxi.com/v1",
    apiKey: process.env.MINIMAX_API_KEY ?? "",
    model: process.env.MINIMAX_MODEL ?? "MiniMax-Text-01",
  }
};

function makeProvider(name: string) {
  const cfg = PROVIDERS[name];
  if (!cfg) throw new Error(`unknown provider: ${name}`);

  

  // deepseek / MiniMax 走 ChatOpenAI（兼容协议）
  return new ChatOpenAI({
    model: cfg.model,
    temperature: 0,
    apiKey: cfg.apiKey,
    configuration: { baseURL: cfg.baseURL }, // 关键：换 baseURL
  }) as any;
}

// ---------- 2) 普通调用 ----------
export async function basicInvoke(llm: any, prompt = "用一句话解释什么是 React Server Component。") {
  const res = await llm.invoke(prompt);
  console.log(`[${llm?.model ?? "?"}]`, res.content);
  return res;
}

// ---------- 3) 流式输出 ----------
//
// stream() 返回 AsyncIterable<BaseMessageChunk>，逐 token 增量。
// 注意：Ollama 0.2+ 也支持 stream。

export async function streamingChat(llm: any) {
  const stream = await llm.stream("写一首关于 TypeScript 的俳句。");

  let full = "";
  process.stdout.write(`[stream][${llm?.model ?? "?"}] `);
  for await (const chunk of stream) {
    const text =
      typeof chunk.content === "string"
        ? chunk.content
        : (chunk.content as any[]).map((p) => p.text ?? "").join("");
    full += text;
    process.stdout.write(text);
  }
  console.log("\n[stream-done]", full);
  return full;
}

// ---------- 4) 结构化输出 ----------
//
// withStructuredOutput() 把 zod schema 编译成 function-calling tool，
// 让模型按 schema 返回 JSON，再校验 parse。
// 注意：Ollama 的某些小模型函数调用支持有限，可能报错。

export async function structuredJoke(llm: any) {
  const schema = z.object({
    setup: z.string().describe("笑话铺垫"),
    punchline: z.string().describe("笑点"),
    rating: z.number().min(1).max(10).describe("好笑程度 1-10"),
  });

  const structured = llm.withStructuredOutput(schema, {
    name: "joke",
    method: "functionCalling",
  });

  const obj = await structured.invoke("讲一个关于程序员的冷笑话");
  console.log(`[structured][${llm?.model ?? "?"}]`, obj);
  return obj;
}

// ---------- 5) 交互式对话 ----------
//
// 支持键盘输入，流式输出回复，按 q 退出

export async function interactiveChat(llm: any) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  // 包装 rl.question 为 Promise
  const question = (prompt: string): Promise<string> =>
    new Promise((resolve) => rl.question(prompt, resolve));

  console.log(`\n===== 交互模式 [${llm?.model ?? "?"}] =====`);
  console.log("输入内容后按回车发送，输入 q 退出\n");

  while (true) {
    try {
      const input = await question("你: ");

      if (input.trim().toLowerCase() === "q") {
        console.log("退出交互模式");
        break;
      }

      if (!input.trim()) continue;

      // 流式输出
      process.stdout.write("AI: ");
      const stream = await llm.stream(input);

      let full = "";
      for await (const chunk of stream) {
        const text =
          typeof chunk.content === "string"
            ? chunk.content
            : (chunk.content as any[]).map((p) => p.text ?? "").join("");
        full += text;
        process.stdout.write(text);
      }
      console.log("\n");
    } catch (err: any) {
      console.error(`\n错误: ${err.message ?? err}\n`);
    }
  }

  rl.close();
}

// ---------- run ----------
if (process.argv[2] === "run") {
  // 交互模式：npm run 01:chat（默认）
  // 预设测试：npm run 01:model -- run deepseek 或 npm run 01:model -- run
  const arg = process.argv[3];
  const mode = process.argv[4]; // 用于区分交互模式指定 provider 或测试模式

  // 如果第三个参数是 run，进入预设测试模式
  if (arg === "run") {
    const targets = mode === "--all"
      ? Object.keys(PROVIDERS)
      : mode
        ? [mode]
        : ["deepseek"];

    for (const name of targets) {
      console.log(`\n===== ${name} =====`);
      try {
        const llm = makeProvider(name);

        await basicInvoke(llm);

        // Ollama 小模型流式经常漏字，跳过 structured 给个清晰错误
        if (name !== "ollama") {
          await streamingChat(llm);
          await structuredJoke(llm);
        } else {
          await streamingChat(llm);
          console.log("[ollama] 跳过 withStructuredOutput（小模型函数调用支持有限）");
        }
      } catch (err: any) {
        console.log(`[${name}] ERROR`, err.message ?? err);
      }
    }
  } else {
    // 交互模式（默认），第三个参数是 provider 名
    const name = arg || "deepseek";
    try {
      const llm = makeProvider(name);
      await interactiveChat(llm);
    } catch (err: any) {
      console.log(`[${name}] ERROR`, err.message ?? err);
    }
  }
}
