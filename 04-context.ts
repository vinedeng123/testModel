/**
 * Demo 04 — Context (Runtime & Configurable)
 *
 * LangChain 的"上下文"分两层：
 *
 *   A. 静态 system prompt — string，写死在 systemMessage 里
 *   B. Dynamic runtime context — 通过 config.configurable 注入 Node state，
 *      可在 prompt 中通过模板变量访问。
 *
 * 文档：
 *   https://docs.langchain.com/oss/javascript/langgraph/use-graph-api
 *   https://docs.langchain.com/oss/javascript/langchain/runtime
 */

import {
  StateGraph,
  Annotation,
  MemorySaver,
} from "@langchain/langgraph";
import { ChatPromptTemplate } from "@langchain/core/prompts";
import { ChatOpenAI } from "@langchain/openai";
import { MessagesAnnotation } from "@langchain/langgraph";
import * as readline from "node:readline";
import { makeLLM } from "./provider.js";

const GraphState = Annotation.Root({
  ...MessagesAnnotation.spec,
  // 业务字段
  userTier: Annotation<"free" | "pro" | "enterprise">({
    reducer: (x, y) => y ?? x,
    default: () => "free",
  }),
});

// ---------- 1) prompt 模板里读取 configurable ----------
//
// template 里 {{userName}} {{language}} 是「可配置字段」，
// 通过 invoke(input, { configurable: {...} }) 注入。
// 这种做法常用于多租户 / 多语言场景。

export async function configurablePrompt() {
  const { llm: llmBase } = makeLLM();
  const llm = llmBase as unknown as ChatOpenAI;

  const prompt = ChatPromptTemplate.fromMessages([
    [
      "system",
      `你是 {{assistantName}}，专精于 {{language}} 生态。`,
    ],
    ["human", "{question}"],
  ]);

  const chain = prompt.pipe(llm);

  const out1 = await chain.invoke(
    { question: "解释 virtual DOM" },
    {
      configurable: {
        assistantName: "Alex",
        language: "JavaScript",
      },
    },
  );
  console.log("[configurable-A]", out1.content);

  const out2 = await chain.invoke(
    { question: "解释 virtual DOM" },
    {
      configurable: {
        assistantName: "小明",
        language: "Rust",
      },
    },
  );
  console.log("[configurable-B]", out2.content);
}

// ---------- 2) graph state 中存上下文 ----------
//
// 把上下文做成 state 的一部分，配合 reducer 持久化和变更。
// 这条路径里 context 出现在 state 字段，Node 里可以直接读到。

export async function stateScopedContext() {
  const { llm: llmBase } = makeLLM();
  const llm = llmBase as unknown as ChatOpenAI;

  const wf = new StateGraph(GraphState)
    .addNode("answer", async (s) => {
      const persona =
        s.userTier === "pro"
          ? "你是 Pro 用户助手，可以引用高级文档。"
          : "你是免费版助手。";
      const r = await llm.invoke([
        { role: "system", content: persona },
        ...s.messages,
      ]);
      return { messages: [r] };
    })
    .addEdge("__start__", "answer" as any)
    .compile({ checkpointer: new MemorySaver() });

  const cfg = { configurable: { thread_id: "t1" } };

  const r1 = await wf.invoke(
    {
      messages: [{ role: "user", content: "高级 API 我能用吗？" } as any],
      userTier: "free",
    },
    cfg,
  );
  console.log("[ctx-free]", r1.messages.at(-1)?.content);

  const r2 = await wf.invoke(
    {
      messages: [{ role: "user", content: "高级 API 我能用吗？" } as any],
      userTier: "pro",
    },
    cfg,
  );
  console.log("[ctx-pro]", r2.messages.at(-1)?.content);
}

// ---------- 3) 交互式上下文对话 ----------
//
// 支持 configurable 注入变量（assistantName, language 等）

export async function interactiveContextChat() {
  const { llm: llmBase } = makeLLM();
  const llm = llmBase as unknown as ChatOpenAI;

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const question = (prompt: string): Promise<string> =>
    new Promise((resolve) => rl.question(prompt, resolve));

  // 获取可配置变量
  const assistantName = await question("助手名称（直接回车用默认）: ") || "小助手";
  const language = await question("语言（直接回车用默认）: ") || "JavaScript";

  const prompt = ChatPromptTemplate.fromMessages([
    [
      "system",
      `你是 ${assistantName}，专精于 ${language} 生态。`,
    ],
    ["human", "{question}"],
  ]);

  const chain = prompt.pipe(llm);

  console.log("\n===== 上下文配置模式 =====");
  console.log(`助手: ${assistantName}, 语言: ${language}`);
  console.log("输入 q 退出\n");

  while (true) {
    try {
      const input = await question("你: ");

      if (input.trim().toLowerCase() === "q") {
        console.log("退出交互模式");
        break;
      }

      if (!input.trim()) continue;

      const out = await chain.invoke({ question: input });
      console.log("AI:", out.content, "\n");
    } catch (err: any) {
      console.error(`\n错误: ${err.message ?? err}\n`);
    }
  }

  rl.close();
}

// ---------- run ----------
if (process.argv[2] === "run") {
  const arg = process.argv[3];

  if (arg === "chat" || !arg) {
    // 交互模式
    await interactiveContextChat();
  } else if (arg === "run") {
    // 预设测试
    await configurablePrompt();
    await stateScopedContext();
  }
}
